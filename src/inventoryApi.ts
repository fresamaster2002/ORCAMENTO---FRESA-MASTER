import { apiFetch } from './api';
import type { StockItem, StockOperation, StockPreview } from '../supabase/functions/_shared/inventoryTypes';

export type { StockItem, StockOperation, StockPreview };
export type InventoryRequest = {
  source: 'manual' | 'document' | 'approval';
  direction?: 'E' | 'S';
  items?: StockItem[];
  quoteId?: string;
  reason?: string;
  documentReference?: string;
  expectedSignature?: string;
  expectedDepositId?: string;
  expectedPhysical?: number;
};
export async function inventoryApi<T>(action: string, body: object = {}, signal?: AbortSignal): Promise<T> {
  const token = localStorage.getItem('fresa_master_bling_token') || '';
  const response = await apiFetch(`/api/bling/inventory/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Bling-Token': token } : {}) },
    body: JSON.stringify(body), signal,
  });
  const result = await response.json();
  if (!response.ok || result.success !== true) throw new Error(result.error || 'Não foi possível acessar o controle de estoque.');
  return result as T;
}

export function operationMessage(operation: StockOperation) {
  if (operation.status === 'completed') return 'Movimentação confirmada no Bling.';
  return 'Movimentação não concluída: há itens pendentes, recusados ou sem confirmação. Não repita a baixa; confira o histórico e os lançamentos no Bling.';
}
