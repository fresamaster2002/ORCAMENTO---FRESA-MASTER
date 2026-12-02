export type StockItem = { productId: string; name: string; quantity: number };
export type StockPreview = { depositId: string; items: (StockItem & { physical: number | null })[]; warnings: string[] };
export type StockOperation = {
  id: string; source: 'manual' | 'document' | 'approval'; direction: 'E' | 'S'; depositId: string;
  reason: string; createdAt: string; fingerprint: string; quoteSignature?: string;
  status: 'processing' | 'completed' | 'partial' | 'unknown';
  items: (StockItem & { status: 'pending' | 'created' | 'rejected' | 'unknown'; movementId?: string; error?: string })[];
};

export function quoteStockSignature(items: unknown) {
  const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  return JSON.stringify((Array.isArray(items) ? items : []).map((raw) => {
    const item = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    return [text(item.blingProductId) || text(item.sku) || text(item.description), item.quantity];
  }).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
}
