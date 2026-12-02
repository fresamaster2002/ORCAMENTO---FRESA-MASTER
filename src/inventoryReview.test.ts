import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialReview, reviewIssues } from './inventoryReview';

test('exige seleção manual e quantidade válida; não escolhe SKU automaticamente', () => {
  const review = initialReview([{ description: 'Fresa', sku: 'A', quantity: 2.5, unit: 'UN', evidence: 'Fresa' }, { description: '', sku: '', quantity: null, unit: '', evidence: '' }]);
  const products = [{ id: '1', name: 'Fresa', sku: 'A' }];
  assert.deepEqual(review, [{ productId: '', quantity: '2,5' }, { productId: '', quantity: '' }]);
  assert.equal(reviewIssues(review, products).length, 3);
  review[0].productId = '1';
  review[1] = { productId: '1', quantity: '0' };
  assert.equal(reviewIssues(review, products).length, 1);
  review[1].quantity = '3';
  assert.deepEqual(reviewIssues(review, products), []);
  assert.equal(reviewIssues(review, []).length, 2);
});
