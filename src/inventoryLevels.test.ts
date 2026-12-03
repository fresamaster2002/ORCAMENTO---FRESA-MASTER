import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { inventoryMinimumStore, matchesInventoryFilter, parseMinimum, physicalInventorySummary, stockStatus } from './inventoryLevels';

test('alertas usam saldo físico conhecido e limite inclusivo sem inventar mínimos', () => {
  assert.equal(stockStatus(null, 10), 'unknown');
  assert.equal(stockStatus(undefined, 10), 'unknown');
  assert.equal(stockStatus(NaN, 10), 'unknown');
  assert.equal(stockStatus(0, undefined), 'empty');
  assert.equal(stockStatus(-2, 5), 'empty');
  assert.equal(stockStatus(5, 5), 'low');
  assert.equal(stockStatus(4.999, 5), 'low');
  assert.equal(stockStatus(5.001, 5), 'ok');
  assert.equal(stockStatus(5, undefined), 'unconfigured');
  assert.equal(stockStatus(1, 0), 'ok');
});

test('mínimo aceita zero e até três casas, recusando valores inválidos', () => {
  assert.equal(parseMinimum('0'), 0);
  assert.equal(parseMinimum('1,250'), 1.25);
  assert.equal(parseMinimum('1000000000'), 1_000_000_000);
  for (const value of ['', '-1', '1,2345', 'Infinity', '1e3', '1000000001', '1,']) assert.equal(parseMinimum(value), null);
});

test('contadores usam somente o depósito físico e incluem todos os produtos sem mínimo', () => {
  const products = [
    { id: '1', name: 'A', sku: '', balance: { physical: 100, virtual: 100, deposits: [{ id: 'physical', physical: 0, virtual: 0 }, { id: 'other', physical: 100, virtual: 100 }] } },
    { id: '2', name: 'B', sku: '', balance: { physical: 3, virtual: 3, deposits: [{ id: 'physical', physical: 3, virtual: 3 }] } },
    { id: '3', name: 'C', sku: '', balance: { physical: 8, virtual: 8, deposits: [{ id: 'other', physical: 8, virtual: 8 }] } },
  ];
  assert.deepEqual(physicalInventorySummary(products, 'physical', { '2': 3 }), { empty: 1, low: 1, unknown: 1, unconfigured: 2 });
  assert.deepEqual(physicalInventorySummary(products, 'other', { '2': 3 }), { empty: 0, low: 0, unknown: 1, unconfigured: 2 });
  assert.deepEqual(products.filter((product) => matchesInventoryFilter(product, 'empty', 'physical', { '2': 3 })).map((product) => product.id), ['1']);
  assert.deepEqual(products.filter((product) => matchesInventoryFilter(product, 'low', 'physical', { '2': 3 })).map((product) => product.id), ['2']);
  assert.deepEqual(products.filter((product) => matchesInventoryFilter(product, 'unknown', 'physical', { '2': 3 })).map((product) => product.id), ['3']);
  assert.deepEqual(products.filter((product) => matchesInventoryFilter(product, 'unconfigured', 'physical', { '2': 3 })).map((product) => product.id), ['1', '3']);
});
test('mínimos são lidos, gravados e removidos apenas para o proprietário', async () => {
  const requests: { method: string; url: URL; body: string }[] = [];
  const database = createClient('https://supabase.test', 'public-key', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      requests.push({ method: init?.method || 'GET', url, body: String(init?.body || '') });
      if (!init?.method || init.method === 'GET') return Response.json([{ product_id: '123', minimum: 2.5 }]);
      return new Response(null, { status: 204 });
    } },
  });
  const store = inventoryMinimumStore(database, 'owner');
  assert.deepEqual(await store.list(), { '123': 2.5 });
  await store.save('123', 4);
  await store.save('123', null);
  assert.equal(requests[0].url.searchParams.get('owner_id'), 'eq.owner');
  assert.deepEqual(JSON.parse(requests[1].body), { owner_id: 'owner', product_id: '123', minimum: 4 });
  assert.equal(requests[2].method, 'DELETE');
  assert.equal(requests[2].url.searchParams.get('owner_id'), 'eq.owner');
  assert.equal(requests[2].url.searchParams.get('product_id'), 'eq.123');
  await assert.rejects(store.save('invalid', 2), /inválido/);
});

test('falha no banco não aparece como lista vazia ou gravação concluída', async () => {
  const database = createClient('https://supabase.test', 'public-key', {
    auth: { persistSession: false },
    global: { fetch: async () => Response.json({ message: 'unavailable' }, { status: 503 }) },
  });
  const store = inventoryMinimumStore(database, 'owner');
  await assert.rejects(store.list(), /Não foi possível carregar/);
  await assert.rejects(store.save('123', 2), /Não foi possível salvar/);
});
