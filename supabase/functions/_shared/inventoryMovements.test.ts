import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createInventoryStore, executeInventoryMovement, handleInventoryAction, previewInventoryMovement, type InventoryStore, type StockOperation } from './inventoryMovements.ts';
import { quoteStockSignature } from './inventoryTypes.ts';

function fixture() {
  const operations = new Map<string, StockOperation>();
  const quote = { status: 'approved', items: [{ description: 'Fresa A', blingProductId: '101', sku: 'A', quantity: 2 }] };
  let depositId = '22';
  const store: InventoryStore = {
    settings: async () => depositId,
    configure: async (id) => { depositId = id; },
    quote: async () => structuredClone(quote),
    get: async (id) => structuredClone(operations.get(id) || null),
    reserve: async (record) => {
      if (operations.has(record.id)) return false;
      operations.set(record.id, structuredClone(record)); return true;
    },
    save: async (record) => { operations.set(record.id, structuredClone(record)); },
    history: async () => [...operations.values()],
  };
  const input = { source: 'manual', direction: 'S', operationId: 'test-1', reason: 'Ajuste conferido', confirm: true, expectedDepositId: '22', items: [{ productId: '101', name: 'Fresa A', quantity: 2 }] };
  return { store, operations, quote, input };
}

function mockBling(t: TestContext, options: {
  physical?: number | null;
  write?: (payload: Record<string, unknown>, index: number) => Response | Promise<Response>;
} = {}) {
  const writes: Record<string, unknown>[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/estoques/saldos?')) {
      const ids = new URL(url).searchParams.getAll('idsProdutos[]');
      assert.ok(ids.length <= 100);
      return Response.json({ data: ids.map((id) => ({ produto: { id: Number(id) }, saldoFisicoTotal: 500, depositos: [{ id: 22, saldoFisico: options.physical === undefined ? 10 : options.physical }, { id: 99, saldoFisico: 500 }] })) });
    }
    if (url.endsWith('/estoques') && init?.method === 'POST') {
      const payload = JSON.parse(String(init.body));
      writes.push(payload);
      return options.write ? options.write(payload, writes.length) : Response.json({ data: { id: 800 + writes.length } }, { status: 201 });
    }
    if (url.endsWith('/produtos/101')) return Response.json({ data: { id: 101, nome: 'Fresa A', codigo: 'A', tributacao: { ncm: '8207.70.10' } } });
    if (url.includes('/depositos?')) return Response.json({ data: [{ id: 22, descricao: 'Físico' }] });
    throw new Error(`Consulta inesperada: ${url}`);
  });
  return writes;
}

test('prévia usa só o depósito físico e soma repetições, sem gravar', async (t) => {
  const { store, input, operations } = fixture();
  const writes = mockBling(t, { physical: 1 });
  const result = await previewInventoryMovement({ ...input, items: [...input.items, ...input.items] }, 'token', store);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].quantity, 4);
  assert.equal(result.items[0].physical, 1);
  assert.match(result.warnings[0], /saldo 1, saída 4/);
  assert.equal(writes.length, 0);
  assert.equal(operations.size, 0);
});

test('entrada escreve contrato oficial e reserva estado incerto antes do POST', async (t) => {
  const { store, input, operations } = fixture();
  const writes = mockBling(t, { write: async (payload) => {
    assert.equal(operations.get(input.operationId)?.items[0].status, 'unknown');
    assert.deepEqual(payload.produto, { id: 101 });
    assert.deepEqual(payload.deposito, { id: 22 });
    assert.equal(payload.operacao, 'E');
    assert.equal(payload.quantidade, 2);
    return Response.json({ data: { id: 777 } }, { status: 201 });
  } });
  const result = await executeInventoryMovement({ ...input, direction: 'E' }, 'token', store);
  assert.equal(result.operation.status, 'completed');
  assert.equal(result.operation.items[0].movementId, '777');
  assert.equal(writes.length, 1);
  assert.equal(operations.get(input.operationId)?.status, 'completed');
});

test('saldo insuficiente só permite saída após confirmação explícita, sem bloquear o orçamento', async (t) => {
  const { store, input, quote, operations } = fixture();
  const writes = mockBling(t, { physical: 0 });
  await assert.rejects(executeInventoryMovement(input, 'token', store), /Não temos peças suficientes/);
  assert.equal(operations.size, 0);
  assert.equal(writes.length, 0);
  assert.equal(quote.status, 'approved');
  const result = await executeInventoryMovement({ ...input, allowNegative: true }, 'token', store);
  assert.equal(result.operation.status, 'completed');
  assert.equal(writes.length, 1);
});

test('saldo desconhecido nunca vira zero silenciosamente', async (t) => {
  const { store, input } = fixture();
  mockBling(t, { physical: null });
  const preview = await previewInventoryMovement(input, 'token', store);
  assert.equal(preview.items[0].physical, null);
  assert.match(preview.warnings[0], /não informado/);
  await assert.rejects(executeInventoryMovement(input, 'token', store), /não informado/);
});

test('contagem bloqueia saldo alterado antes de reservar ou enviar movimentação', async (t) => {
  const { store, input, operations } = fixture();
  const writes = mockBling(t, { physical: 9 });
  await assert.rejects(executeInventoryMovement({ ...input, expectedPhysical: 10 }, 'token', store), /saldo físico mudou/);
  assert.equal(operations.size, 0);
  assert.equal(writes.length, 0);
  const result = await executeInventoryMovement({ ...input, expectedPhysical: 9 }, 'token', store);
  assert.equal(result.operation.status, 'completed');
  assert.equal(writes.length, 1);
});

test('cliques repetidos e reservas concorrentes não repetem lançamentos', async (t) => {
  const { store, input } = fixture();
  const writes = mockBling(t);
  const results = await Promise.all([executeInventoryMovement(input, 'token', store), executeInventoryMovement(input, 'token', store)]);
  assert.equal(results.filter((result) => !result.reused).length, 1);
  assert.equal(writes.length, 1);
  assert.equal((await executeInventoryMovement(input, 'token', store)).reused, true);
  assert.equal(writes.length, 1);
});

test('documento com a mesma referência não baixa duas vezes, mesmo com outro ID de requisição', async (t) => {
  const { store, input } = fixture();
  const writes = mockBling(t);
  const first = await executeInventoryMovement({ ...input, source: 'document', documentReference: 'Full  001' }, 'token', store);
  const repeated = await executeInventoryMovement({ ...input, operationId: 'other', source: 'document', documentReference: ' FULL 001 ' }, 'token', store);
  assert.equal(first.operation.id, repeated.operation.id);
  assert.equal(repeated.reused, true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].operacao, 'S');
});

test('documentos registram entrada ou saída apenas após confirmação e bloqueiam referência conflitante', async (t) => {
  const { store, input } = fixture();
  const writes = mockBling(t);
  const entry = { ...input, source: 'document', direction: 'E', documentReference: 'DOC-ENTRADA' };
  const exit = { ...input, source: 'document', direction: 'S', documentReference: 'DOC-SAIDA' };
  await assert.rejects(executeInventoryMovement({ ...entry, confirm: false }, 'token', store), /confirme/);
  assert.equal(writes.length, 0);
  await executeInventoryMovement(entry, 'token', store);
  await executeInventoryMovement(exit, 'token', store);
  assert.deepEqual(writes.map((write) => write.operacao), ['E', 'S']);
  await assert.rejects(executeInventoryMovement({ ...entry, direction: 'S' }, 'token', store), /outro tipo/);
  await assert.rejects(executeInventoryMovement({ ...entry, expectedDepositId: '99' }, 'token', store), /depósito/);
  await assert.rejects(executeInventoryMovement({ ...entry, items: [{ ...input.items[0], quantity: 3 }] }, 'token', store), /quantidades/);
  assert.equal((await executeInventoryMovement(entry, 'token', store)).reused, true);
  assert.equal(writes.length, 2);
});

test('lote parcial preserva os itens confirmados e não envia os restantes', async (t) => {
  const { store, input } = fixture();
  const writes = mockBling(t, { write: async (_payload, index) => index === 1
    ? Response.json({ data: { id: 777 } }, { status: 201 })
    : Response.json({ error: { description: 'Quantidade recusada' } }, { status: 422 }) });
  const batch = { ...input, items: ['101', '102', '103'].map((productId) => ({ productId, name: productId, quantity: 1 })) };
  const result = await executeInventoryMovement(batch, 'token', store);
  assert.equal(result.operation.status, 'partial');
  assert.deepEqual(result.operation.items.map((item) => item.status), ['created', 'rejected', 'pending']);
  await executeInventoryMovement(batch, 'token', store);
  assert.equal(writes.length, 2);
});

test('timeout ou resposta sem ID bloqueia repetição, sem sucesso falso', async (t) => {
  const { store, input, operations } = fixture();
  t.mock.method(console, 'error', () => undefined);
  const writes = mockBling(t, { write: () => { throw new Error('timeout'); } });
  const result = await executeInventoryMovement(input, 'token', store);
  assert.equal(result.operation.status, 'unknown');
  assert.equal(operations.get(input.operationId)?.items[0].status, 'unknown');
  await executeInventoryMovement(input, 'token', store);
  assert.equal(writes.length, 1);
});

test('falha de persistência antes do POST impede qualquer movimentação', async (t) => {
  const { store, input } = fixture();
  const writes = mockBling(t);
  store.save = async () => { throw new Error('Banco indisponível'); };
  await assert.rejects(executeInventoryMovement(input, 'token', store), /Banco indisponível/);
  await executeInventoryMovement(input, 'token', store);
  assert.equal(writes.length, 0);
});

test('falha ao salvar depois do POST deixa estado protegido e não repete o lançamento', async (t) => {
  const { store, input, operations } = fixture();
  const original = store.save;
  store.save = async (record) => {
    if (record.items[0].status === 'created') throw new Error('Falha ao salvar resultado');
    await original(record);
  };
  const writes = mockBling(t);
  await assert.rejects(executeInventoryMovement(input, 'token', store), /Falha ao salvar resultado/);
  assert.equal(operations.get(input.operationId)?.items[0].status, 'unknown');
  await executeInventoryMovement(input, 'token', store);
  assert.equal(writes.length, 1);
});

test('aprovação usa o pedido salvo, baixa uma vez e rejeita alteração posterior de itens', async (t) => {
  const { store, input, quote } = fixture();
  const writes = mockBling(t);
  const approval = { ...input, source: 'approval', quoteId: 'FM-1', direction: 'E', expectedSignature: quoteStockSignature(quote.items), items: [{ productId: '999', name: 'Ignorar', quantity: 99 }] };
  const result = await executeInventoryMovement(approval, 'token', store);
  assert.equal(result.operation.id, 'quote:FM-1');
  assert.equal(writes[0].operacao, 'S');
  assert.deepEqual(writes[0].produto, { id: 101 });
  assert.equal(writes[0].quantidade, 2);
  await executeInventoryMovement(approval, 'token', store);
  quote.items[0].quantity = 3;
  await assert.rejects(executeInventoryMovement(approval, 'token', store), /já tem uma baixa registrada/);
  assert.equal(writes.length, 1);
});

test('rejeita pedido não aprovado ou alterado e depósito alterado sem enviar baixa', async (t) => {
  const { store, input, quote } = fixture();
  const writes = mockBling(t);
  await assert.rejects(executeInventoryMovement({ ...input, expectedDepositId: '99' }, 'token', store), /depósito físico mudou/);
  quote.status = 'draft';
  await assert.rejects(executeInventoryMovement({ ...input, source: 'approval', quoteId: 'FM-1', expectedSignature: quoteStockSignature(quote.items) }, 'token', store), /Salve a aprovação/);
  await assert.rejects(previewInventoryMovement({ ...input, source: 'approval', quoteId: 'FM-1', expectedSignature: 'stale' }, 'token', store), /itens do pedido mudaram/);
  assert.equal(writes.length, 0);
});

test('configuração só aceita depósito ativo do Bling e valida quantidades', async (t) => {
  const { store, input } = fixture();
  const writes = mockBling(t);
  await assert.rejects(handleInventoryAction('configure', { depositId: '99' }, 'token', store), /depósito ativo/);
  await handleInventoryAction('configure', { depositId: '22' }, 'token', store);
  for (const quantity of [0, -1, NaN, Infinity, '2']) {
    await assert.rejects(previewInventoryMovement({ ...input, items: [{ ...input.items[0], quantity }] }, 'token', store), /quantidade positiva/);
  }
  await assert.rejects(executeInventoryMovement({ ...input, confirm: false }, 'token', store), /confirme/);
  assert.equal(writes.length, 0);
});

test('armazenamento falha explicitamente sem autenticação ou migração', async (t) => {
  await assert.rejects(createInventoryStore('', '', '').settings(), /Entre na conta/);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ message: 'table missing' }, { status: 404 }));
  await assert.rejects(createInventoryStore('https://supabase.test', 'anon', 'Bearer test').settings(), /migração inventory/);
});
