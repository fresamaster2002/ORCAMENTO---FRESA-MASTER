import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listBlingInventory } from './blingInventory.ts';

test('consulta somente leitura, preserva saldos por depósito e não inventa zero', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input); calls.push(url);
    assert.ok(!init?.method || init.method === 'GET');
    if (url.includes('/produtos?')) return Response.json({ data: [
      { id: 101, nome: 'Fresa A', codigo: 'A', situacao: 'A' },
      { id: 102, nome: 'Fresa B', situacao: 'A' },
      { id: 103, nome: 'Inativo', situacao: 'I' },
    ] });
    if (url.includes('/estoques/saldos?')) {
      const params = new URL(url).searchParams;
      assert.deepEqual(params.getAll('idsProdutos[]'), ['101', '102']);
      return Response.json({ data: [{ produto: { id: 101 }, saldoFisicoTotal: 7, saldoVirtualTotal: 6, depositos: [{ id: 22, saldoFisico: 3, saldoVirtual: 2 }] }] });
    }
    throw new Error('Requisição inesperada');
  });
  const result = await listBlingInventory('test-token', 1);
  assert.equal(calls.length, 2);
  assert.equal(result.products.length, 2);
  assert.deepEqual(result.products[0].balance, { physical: 7, virtual: 6, deposits: [{ id: '22', physical: 3, virtual: 2 }] });
  assert.equal(result.products[1].balance, null);
  assert.equal(result.hasMore, false);
});

test('não consulta com token ou página inválidos e rejeita dados inconsistentes', async (t) => {
  await assert.rejects(listBlingInventory('', 1), /Conecte/);
  await assert.rejects(listBlingInventory('token', 0), /página válida/);
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    if (String(input).includes('/produtos?')) return Response.json({ data: [{ id: 1, nome: 'Fresa' }] });
    return Response.json({ data: [{ produto: { id: 2 }, depositos: [] }] });
  });
  await assert.rejects(listBlingInventory('test-token-2', 1), /inconsistentes/);
});
