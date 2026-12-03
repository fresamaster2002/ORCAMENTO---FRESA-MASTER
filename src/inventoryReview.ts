import type { StockItem, StockOperation } from './inventoryApi';
import { normalizeSearch } from './salesInsights';
import type { InventoryStockProduct } from './inventoryLevels';
import type { QuoteItem } from './types';

export type InventoryProduct = { id: string; name: string; sku: string };
export type InvoiceItem = { description: string; sku: string; quantity: number | null; unit: string; evidence: string };
export type ReviewedItem = { productId: string; quantity: string };

export function findQuoteStockProduct(item: Pick<QuoteItem, 'blingProductId' | 'sku'>, products: InventoryStockProduct[]):
  { status: 'found'; product: InventoryStockProduct } | { status: 'unlinked' | 'missing' | 'ambiguous' | 'conflict' } {
  const id = item.blingProductId?.trim();
  if (id) {
    const matches = products.filter((product) => product.id === id);
    if (matches.length !== 1) return { status: matches.length ? 'ambiguous' : 'missing' };
    const sku = item.sku?.trim().toUpperCase();
    if (sku && matches[0].sku.trim().toUpperCase() !== sku) return { status: 'conflict' };
    return { status: 'found', product: matches[0] };
  }
  const sku = item.sku?.trim().toUpperCase();
  if (!sku) return { status: 'unlinked' };
  const matches = products.filter((product) => product.sku.trim().toUpperCase() === sku);
  return matches.length === 1 ? { status: 'found', product: matches[0] } : { status: matches.length ? 'ambiguous' : 'missing' };
}

export function matchesInventorySearch(product: InventoryProduct, query: string): boolean {
  const text = normalizeSearch(`${product.name} ${product.sku} ${product.id}`);
  return normalizeSearch(query).split(/\s+/).filter(Boolean).every((term) => text.includes(term));
}

export function matchesInventoryHistory(operation: StockOperation, products: InventoryProduct[], filters: { query: string; direction: '' | 'E' | 'S'; from: string; to: string }): boolean {
  if (filters.direction && operation.direction !== filters.direction) return false;
  const date = new Date(operation.createdAt);
  if ((filters.from || filters.to) && !Number.isFinite(date.getTime())) return false;
  const localDate = Number.isFinite(date.getTime()) ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` : '';
  if (filters.from && localDate < filters.from || filters.to && localDate > filters.to) return false;
  const productText = operation.items.map((item) => `${item.name} ${item.productId} ${item.movementId || ''} ${products.find((product) => product.id === item.productId)?.sku || ''}`).join(' ');
  const text = normalizeSearch(`${operation.reason} ${operation.id} ${productText}`);
  return normalizeSearch(filters.query).split(/\s+/).filter(Boolean).every((term) => text.includes(term));
}

export function estimatedStockBalance(physical: number | null, quantity: number, direction: 'E' | 'S'): number | null {
  if (physical === null || !Number.isFinite(physical) || !Number.isFinite(quantity)) return null;
  const result = direction === 'E' ? physical + quantity : physical - quantity;
  return Number.isFinite(result) ? result : null;
}

export function physicalCountAdjustment(physical: number | null, counted: number): { direction: 'E' | 'S'; quantity: number } | null {
  if (physical === null || !Number.isFinite(physical) || !Number.isFinite(counted) || counted < 0 || counted > 1e9 || Math.abs(physical) > 1e9) {
    throw new Error('O saldo ou a contagem não é válido para o ajuste.');
  }
  const physicalUnits = Math.round(physical * 1000);
  const countedUnits = Math.round(counted * 1000);
  if (Math.abs(physical * 1000 - physicalUnits) > 0.000001 || Math.abs(counted * 1000 - countedUnits) > 0.000001) {
    throw new Error('A contagem e o saldo devem ter até três casas decimais. Confira no Bling.');
  }
  const difference = countedUnits - physicalUnits;
  if (Math.abs(difference) > 1e12) throw new Error('A diferença está acima do limite permitido.');
  if (!difference) return null;
  return { direction: difference > 0 ? 'E' : 'S', quantity: Math.abs(difference) / 1000 };
}

export function matchesDocumentMovement(direction: 'E' | 'S' | undefined, items: StockItem[] | undefined, operation: StockOperation, depositId: string): boolean {
  if (operation.source !== 'document' || operation.direction !== direction || operation.depositId !== depositId || !items?.length) return false;
  const totals = (entries: StockItem[]) => {
    const result = new Map<string, number>();
    for (const item of entries) result.set(item.productId, (result.get(item.productId) || 0) + item.quantity);
    return [...result.entries()].sort(([a], [b]) => a.localeCompare(b));
  };
  return JSON.stringify(totals(items)) === JSON.stringify(totals(operation.items));
}

export function initialReview(items: InvoiceItem[], products: InventoryProduct[] = []): ReviewedItem[] {
  return items.map((item) => {
    const sku = item.sku.trim().toUpperCase();
    const matches = sku ? products.filter((product) => product.sku.trim().toUpperCase() === sku) : [];
    return {
      productId: matches.length === 1 ? matches[0].id : '',
      quantity: item.quantity === null ? '' : String(item.quantity).replace('.', ','),
    };
  });
}

export function reviewIssues(items: ReviewedItem[], products: InventoryProduct[]): string[] {
  const ids = new Set(products.map((product) => product.id));
  const issues: string[] = [];
  items.forEach((item, index) => {
    if (!ids.has(item.productId)) issues.push(`Item ${index + 1}: selecione um produto disponível do Bling.`);
    const value = item.quantity.trim();
    if (!/^\d+(?:[.,]\d+)?$/.test(value) || !Number.isFinite(Number(value.replace(',', '.'))) || Number(value.replace(',', '.')) <= 0) {
      issues.push(`Item ${index + 1}: informe uma quantidade positiva válida.`);
    }
  });
  return issues;
}
