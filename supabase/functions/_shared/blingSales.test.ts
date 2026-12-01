import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listBlingSales } from './blingSales';

test('consulta pedidos por período em somente leitura, sem criar venda', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(init?.method, 'GET');
    calls.push(String(input));
    return Response.json({ data: [{ id: 12, numero: 1, numeroLoja: 'FM-1', data: '2024-02-29', total: 140, contato: { nome: 'Cliente teste' }, situacao: { valor: 1 } }] });
  });
  const result = await listBlingSales('test', 2024, 2, 1);
  assert.equal(result.sales[0].client, 'Cliente teste');
  assert.equal(result.sales[0].situation, '1');
  assert.equal(result.hasMore, false);
  assert.match(calls[0], /dataInicial=2024-02-01/);
  assert.match(calls[0], /dataFinal=2024-02-29/);
  assert.equal(calls.length, 1);
  await assert.rejects(listBlingSales('test', 2024, 13, 1), /válidos/);
  await assert.rejects(listBlingSales('', 2024, 2, 1), /Conecte/);
  assert.equal(calls.length, 1);
});

test('paginação e respostas inválidas não aparecem como sucesso vazio', async (t) => {
  let mode = 'full';
  t.mock.method(globalThis, 'fetch', async () => {
    if (mode === 'error') return Response.json({ error: { message: 'Sem permissão' } }, { status: 403 });
    if (mode === 'invalid') return Response.json({ data: [{ id: 1, data: '2024-03-01', total: 5 }] });
    return Response.json({ data: Array.from({ length: 100 }, (_, i) => ({ id: i + 1, data: '2024-02-01', total: 5 })) });
  });
  assert.equal((await listBlingSales('test', 2024, 2, 1)).hasMore, true);
  assert.equal((await listBlingSales('test', 2024, 2, 100)).limitReached, true);
  mode = 'invalid';
  await assert.rejects(listBlingSales('test', 2024, 2, 1), /válidos/);
  mode = 'error';
  await assert.rejects(listBlingSales('test', 2024, 2, 1), /Sem permissão/);
});
