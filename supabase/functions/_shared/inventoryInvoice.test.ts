import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractInventoryInvoice, normalizeInventoryInvoice, validInvoiceKey } from './inventoryInvoice.ts';

const key = '35260112345678000199550010000000011000000001';
const reading = { key, keyEvidence: `Chave ${key}`, number: '39', items: [{ description: 'Fresa teste', sku: 'A', quantity: 3, unit: 'UN', evidence: 'A Fresa teste 3 UN' }], warnings: [] };

test('prévia valida chave e mantém itens e evidências sem movimentar estoque', async () => {
  let calls = 0;
  const response = await extractInventoryInvoice({ file: { base64: 'YWJjZA==', mimeType: 'application/pdf' } }, {
    apiKey: 'fake-key',
    fetcher: async (url, init) => {
      calls++;
      assert.match(String(url), /generativelanguage\.googleapis\.com/);
      assert.equal(init?.method, 'POST');
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(reading) }] } }] });
    },
  });
  assert.equal(calls, 1);
  assert.equal(validInvoiceKey(key), true);
  assert.equal(response.invoice.key, key);
  assert.equal(response.invoice.items[0].quantity, 3);
});

test('chave inválida ou sem evidência não é apresentada como válida', () => {
  assert.equal(validInvoiceKey(`${key.slice(0, -1)}0`), false);
  assert.equal(normalizeInventoryInvoice({ ...reading, keyEvidence: '' }).key, '');
  const result = normalizeInventoryInvoice({ ...reading, items: [{ description: 'Fresa', quantity: 0 }] });
  assert.equal(result.items[0].quantity, null);
  assert.ok(result.warnings.some((warning) => warning.includes('item 1')));
});

test('documento inválido e resposta incompleta geram erro explícito', async () => {
  await assert.rejects(extractInventoryInvoice({ text: 'NF' }, { apiKey: 'fake-key' }), /Anexe/);
  await assert.rejects(extractInventoryInvoice({ file: { base64: 'YWJjZA==', mimeType: 'application/pdf' } }, {
    apiKey: 'fake-key', fetcher: async () => Response.json({ candidates: [{ finishReason: 'MAX_TOKENS' }] }),
  }), /incompleta/);
  assert.throws(() => normalizeInventoryInvoice({ items: [] }), /lista válida/);
});
