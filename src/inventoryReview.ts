export type InventoryProduct = { id: string; name: string; sku: string };
export type InvoiceItem = { description: string; sku: string; quantity: number | null; unit: string; evidence: string };
export type ReviewedItem = { productId: string; quantity: string };

export function initialReview(items: InvoiceItem[]): ReviewedItem[] {
  return items.map((item) => ({ productId: '', quantity: item.quantity === null ? '' : String(item.quantity).replace('.', ',') }));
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
