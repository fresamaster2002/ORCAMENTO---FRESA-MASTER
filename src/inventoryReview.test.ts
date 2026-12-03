import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimatedStockBalance, findQuoteStockProduct, initialReview, matchesDocumentMovement, matchesInventoryHistory, matchesInventorySearch, physicalCountAdjustment, reviewIssues } from './inventoryReview';
import type { StockOperation } from './inventoryApi';

test('identifica apenas códigos exatos e únicos e exige quantidade válida', () => {
  const review = initialReview([{ description: 'Fresa', sku: 'A', quantity: 2.5, unit: 'UN', evidence: 'Fresa' }, { description: '', sku: '', quantity: null, unit: '', evidence: '' }]);
  const products = [{ id: '1', name: 'Fresa', sku: 'A' }];
  assert.deepEqual(review, [{ productId: '', quantity: '2,5' }, { productId: '', quantity: '' }]);
  assert.equal(initialReview([{ description: 'Fresa', sku: ' a ', quantity: 1, unit: 'UN', evidence: 'Fresa' }], products)[0].productId, '1');
  assert.equal(initialReview([{ description: 'Fresa', sku: 'A', quantity: 1, unit: 'UN', evidence: 'Fresa' }], [...products, { id: '2', name: 'Outra', sku: 'a' }])[0].productId, '');
  assert.equal(initialReview([{ description: 'Fresa', sku: 'A-1', quantity: 1, unit: 'UN', evidence: 'Fresa' }], products)[0].productId, '');
  assert.equal(reviewIssues(review, products).length, 3);
  review[0].productId = '1';
  review[1] = { productId: '1', quantity: '0' };
  assert.equal(reviewIssues(review, products).length, 1);
  review[1].quantity = '3';
  assert.deepEqual(reviewIssues(review, products), []);
  assert.equal(reviewIssues(review, []).length, 2);
});

test('confere tipo e quantidades de uma referência já utilizada antes de exibir sucesso', () => {
  const operation: StockOperation = {
    id: 'document:test', source: 'document', direction: 'E', depositId: '1', reason: 'teste',
    createdAt: '2026-01-01', fingerprint: '', status: 'completed',
    items: [{ productId: '10', name: 'Fresa', quantity: 3, status: 'created' }],
  };
  const items = [{ productId: '10', name: 'Fresa', quantity: 1 }, { productId: '10', name: 'Fresa', quantity: 2 }];
  assert.equal(matchesDocumentMovement('E', items, operation, '1'), true);
  assert.equal(matchesDocumentMovement('S', items, operation, '1'), false);
  assert.equal(matchesDocumentMovement('E', items, operation, '2'), false);
  assert.equal(matchesDocumentMovement('E', [{ ...items[0], quantity: 4 }], operation, '1'), false);
  assert.equal(matchesDocumentMovement('E', [], operation, '1'), false);
});

test('pesquisa produtos por nome, código ou ID sem depender de acentos ou ordem', () => {
  const product = { id: '12345', name: 'Fresa cônica 6mm', sku: 'FM-A1' };
  assert.equal(matchesInventorySearch(product, '6MM conica'), true);
  assert.equal(matchesInventorySearch(product, 'fm-a1'), true);
  assert.equal(matchesInventorySearch(product, '12345'), true);
  assert.equal(matchesInventorySearch(product, '6mm 8mm'), false);
});

test('estima entrada e saída sem transformar saldo desconhecido em zero', () => {
  assert.equal(estimatedStockBalance(15, 3, 'E'), 18);
  assert.equal(estimatedStockBalance(15, 3, 'S'), 12);
  assert.equal(estimatedStockBalance(1, 3, 'S'), -2);
  assert.equal(estimatedStockBalance(1.5, 0.25, 'E'), 1.75);
  assert.equal(estimatedStockBalance(1.5, 0.25, 'S'), 1.25);
  assert.equal(estimatedStockBalance(null, 3, 'E'), null);
});

test('contagem calcula apenas a diferença exata e recusa saldo desconhecido', () => {
  assert.deepEqual(physicalCountAdjustment(15, 18), { direction: 'E', quantity: 3 });
  assert.deepEqual(physicalCountAdjustment(15, 12), { direction: 'S', quantity: 3 });
  assert.deepEqual(physicalCountAdjustment(0.1, 0.3), { direction: 'E', quantity: 0.2 });
  assert.equal(physicalCountAdjustment(15, 15), null);
  assert.throws(() => physicalCountAdjustment(null, 3), /não é válido/);
  assert.throws(() => physicalCountAdjustment(1.0001, 3), /três casas/);
});

test('histórico filtra produto, motivo, tipo e data local', () => {
  const operation: StockOperation = { id: 'op1', source: 'manual', direction: 'E', depositId: '1', reason: 'Chegada de importação', createdAt: '2026-03-05T12:00:00', fingerprint: '', status: 'completed', items: [{ productId: '10', name: 'Fresa cônica', quantity: 3, status: 'created' }] };
  const products = [{ id: '10', name: 'Fresa cônica', sku: 'FM-10' }];
  const filters = { query: 'conica importacao', direction: 'E' as const, from: '2026-03-05', to: '2026-03-05' };
  assert.equal(matchesInventoryHistory(operation, products, filters), true);
  assert.equal(matchesInventoryHistory(operation, products, { ...filters, query: 'fm-10' }), true);
  assert.equal(matchesInventoryHistory(operation, products, { ...filters, direction: 'S' }), false);
  assert.equal(matchesInventoryHistory(operation, products, { ...filters, from: '2026-03-06' }), false);
});

test('identifica o produto do orçamento apenas por ID ou SKU exato e único', () => {
  const products = [
    { id: '1', name: 'Fresa 6x22', sku: 'FM-1', balance: null },
    { id: '2', name: 'Fresa 6x22', sku: 'FM-2', balance: null },
  ];
  assert.deepEqual(findQuoteStockProduct({ blingProductId: '2', sku: 'fm-2' }, products), { status: 'found', product: products[1] });
  assert.deepEqual(findQuoteStockProduct({ sku: ' fm-1 ' }, products), { status: 'found', product: products[0] });
  assert.equal(findQuoteStockProduct({ blingProductId: '1', sku: 'FM-2' }, products).status, 'conflict');
  assert.equal(findQuoteStockProduct({ blingProductId: '3', sku: 'FM-1' }, products).status, 'missing');
  assert.equal(findQuoteStockProduct({ sku: 'FM-1' }, [...products, { ...products[0], id: '3' }]).status, 'ambiguous');
  assert.equal(findQuoteStockProduct({}, products).status, 'unlinked');
});
