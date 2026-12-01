import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { backupStore, decryptBackup, encryptBackup, validateBackup, type BackupData } from './backup';

const original: BackupData = {
  format: 'fresa-master-data', version: 1, ownerId: 'owner-test', createdAt: '2026-12-01T12:00:00Z',
  rows: [
    { id: 'FM-001', quote: { id: 'FM-001', client: { name: 'Cliente fictício' }, commercial: { payments: [{ amount: 40 }] }, bling: { orderId: 99 } }, updated_at: '2026-11-02T12:00:00Z' },
    { id: 'SALES-GOAL:2026-11', quote: { version: 1, amount: 2000 }, updated_at: '2026-11-01T12:00:00Z' },
    { id: 'ME-PRODUCTION:FM-001', quote: { status: 'test' }, updated_at: '2026-11-01T12:00:00Z' },
  ],
};

test('backup criptografado preserva dados e exige senha e proprietário corretos', async () => {
  const first = await encryptBackup(original, 'senha-segura-1234');
  const second = await encryptBackup(original, 'senha-segura-1234');
  assert.notEqual(first, second);
  assert.doesNotMatch(first, /Cliente fictício|FM-001|owner-test/);
  assert.deepEqual(await decryptBackup(first, 'senha-segura-1234', 'owner-test'), original);
  await assert.rejects(decryptBackup(first, 'senha-incorreta-1', 'owner-test'), /Senha incorreta/);
  await assert.rejects(decryptBackup(first, 'senha-segura-1234', 'outra-conta'), /outra conta/);
  await assert.rejects(encryptBackup(original, 'curta'), /12 caracteres/);
  const broken = JSON.parse(first);
  broken.data = broken.data.slice(0, -8) + 'AAAAAAAA';
  await assert.rejects(decryptBackup(JSON.stringify(broken), 'senha-segura-1234', 'owner-test'), /corrompido/);
  await assert.rejects(decryptBackup('{', 'senha-segura-1234', 'owner-test'), /inválido/);
});

test('rejeita registros duplicados ou incompletos antes de restaurar', () => {
  assert.throws(() => validateBackup({ ...original, rows: [original.rows[0], original.rows[0]] }, 'owner-test'), /duplicados/);
  assert.throws(() => validateBackup({ ...original, rows: [{ id: 'a', quote: null, updated_at: '' }] }, 'owner-test'), /inválidos/);
  assert.throws(() => validateBackup({ ...original, ownerId: 'other' }, 'owner-test'), /outra conta/);
});

test('restauração só insere ausentes, inclusive se registro surgir após a prévia', async () => {
  const existing = new Map<string, Record<string, unknown>>([['FM-001', { id: 'FM-001', quote: { client: 'não sobrescrever' }, updated_at: '2026-12-01T12:00:00Z', owner_id: 'owner-test' }]]);
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (init?.method === 'GET') return Response.json([...existing.values()]);
    assert.equal(init?.method, 'POST');
    assert.match(new Headers(init.headers).get('Prefer') || '', /resolution=ignore-duplicates/);
    assert.equal(url.searchParams.get('on_conflict'), 'owner_id,id');
    const rows = JSON.parse(String(init?.body)) as Array<{ id: string; owner_id: string }>;
    const inserted: Array<{ id: string }> = [];
    for (const row of rows) {
      assert.equal(row.owner_id, 'owner-test');
      if (!existing.has(row.id)) { existing.set(row.id, row); inserted.push({ id: row.id }); }
    }
    return Response.json(inserted, { status: 201 });
  };
  const db = createClient('https://example.test', 'fake-key', { global: { fetch: fetcher } });
  const store = backupStore(db, 'owner-test');
  assert.equal((await store.read()).length, 1);
  existing.set('SALES-GOAL:2026-11', { id: 'SALES-GOAL:2026-11', quote: { amount: 3000 }, owner_id: 'owner-test' });
  assert.deepEqual(await store.restore(original.rows), { inserted: 1, skipped: 2 });
  assert.deepEqual(existing.get('FM-001')?.quote, { client: 'não sobrescrever' });
  assert.deepEqual(existing.get('SALES-GOAL:2026-11')?.quote, { amount: 3000 });
  assert.deepEqual(await store.restore(original.rows), { inserted: 0, skipped: 3 });
});

test('falha no segundo lote informa progresso parcial e nunca pede substituição', async () => {
  let writes = 0;
  const fetcher: typeof fetch = async (_input, init) => {
    assert.match(new Headers(init?.headers).get('Prefer') || '', /resolution=ignore-duplicates/);
    writes++;
    if (writes === 2) return Response.json({ message: 'Falha simulada' }, { status: 503 });
    const rows = JSON.parse(String(init?.body)) as Array<{ id: string }>;
    return Response.json(rows.map(({ id }) => ({ id })), { status: 201 });
  };
  const db = createClient('https://example.test', 'fake-key', { global: { fetch: fetcher } });
  const rows = Array.from({ length: 101 }, (_, index) => ({ id: `FM-${index}`, quote: { id: `FM-${index}` }, updated_at: '2026-01-01T00:00:00Z' }));
  await assert.rejects(backupStore(db, 'owner-test').restore(rows), /interrompida após 100 registros inseridos/);
  assert.equal(writes, 2);
});
