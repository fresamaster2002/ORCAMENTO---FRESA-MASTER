import type { SupabaseClient } from '@supabase/supabase-js';

export type InventoryBalance = { physical: number | null; virtual: number | null };
export type InventoryStockProduct = { id: string; name: string; sku: string; balance: (InventoryBalance & { deposits: (InventoryBalance & { id: string })[] }) | null };
export type StockStatus = 'unknown' | 'empty' | 'low' | 'ok' | 'unconfigured';
export type InventoryFilter = 'all' | 'empty' | 'low' | 'unknown' | 'unconfigured';

export function stockStatus(balance: number | null | undefined, minimum: number | undefined): StockStatus {
  if (typeof balance !== 'number' || !Number.isFinite(balance)) return 'unknown';
  if (balance <= 0) return 'empty';
  if (minimum === undefined) return 'unconfigured';
  return balance <= minimum ? 'low' : 'ok';
}

export function matchesInventoryFilter(product: InventoryStockProduct, filter: InventoryFilter, depositId: string, minimums: Record<string, number>): boolean {
  if (filter === 'all') return true;
  if (filter === 'unconfigured') return minimums[product.id] === undefined;
  const balance = product.balance?.deposits.find((deposit) => deposit.id === depositId)?.physical;
  return stockStatus(balance, minimums[product.id]) === filter;
}

export function physicalInventorySummary(products: InventoryStockProduct[], depositId: string, minimums: Record<string, number>) {
  const counts = { empty: 0, low: 0, unknown: 0, unconfigured: 0 };
  for (const product of products) {
    const balance = product.balance?.deposits.find((deposit) => deposit.id === depositId)?.physical;
    const status = stockStatus(balance, minimums[product.id]);
    if (status === 'empty' || status === 'low' || status === 'unknown') counts[status]++;
    if (minimums[product.id] === undefined) counts.unconfigured++;
  }
  return counts;
}

export function parseMinimum(input: string): number | null {
  const value = input.trim();
  if (!/^\d+(?:[.,]\d{1,3})?$/.test(value)) return null;
  const number = Number(value.replace(',', '.'));
  return Number.isFinite(number) && number <= 1_000_000_000 ? number : null;
}

export function inventoryMinimumStore(database: SupabaseClient, ownerId: string) {
  return {
    async list(): Promise<Record<string, number>> {
      const result: Record<string, number> = {};
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await database.from('inventory_minimums').select('product_id,minimum')
          .eq('owner_id', ownerId).order('product_id').range(offset, offset + 999).abortSignal(AbortSignal.timeout(15000));
        if (error || !data) throw new Error('Não foi possível carregar os mínimos de estoque. Confira a conexão e a configuração do banco.');
        for (const row of data) {
          const value = Number(row.minimum);
          if (!/^[1-9]\d*$/.test(row.product_id) || !Number.isFinite(value) || value < 0 || value > 1_000_000_000) {
            throw new Error('O banco retornou um mínimo de estoque inválido.');
          }
          result[row.product_id] = value;
        }
        if (data.length < 1000) return result;
      }
    },
    async save(productId: string, minimum: number | null) {
      if (!/^[1-9]\d*$/.test(productId) || (minimum !== null && (!Number.isFinite(minimum) || minimum < 0 || minimum > 1_000_000_000))) {
        throw new Error('Produto ou mínimo de estoque inválido.');
      }
      const query = minimum === null
        ? database.from('inventory_minimums').delete().eq('owner_id', ownerId).eq('product_id', productId)
        : database.from('inventory_minimums').upsert({ owner_id: ownerId, product_id: productId, minimum }, { onConflict: 'owner_id,product_id' });
      const { error } = await query.abortSignal(AbortSignal.timeout(15000));
      if (error) throw new Error('Não foi possível salvar o mínimo. Confira a conexão e tente novamente.');
    },
  };
}
