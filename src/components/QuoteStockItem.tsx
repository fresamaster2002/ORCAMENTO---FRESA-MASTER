import { AlertCircle, Boxes } from 'lucide-react';
import { findQuoteStockProduct } from '../inventoryReview';
import { stockStatus, type InventoryStockProduct, type StockStatus } from '../inventoryLevels';
import type { QuoteItem } from '../types';

export type QuoteStock =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; products: InventoryStockProduct[]; depositId: string; depositName: string; checkedAt: Date };

export type QuoteMinimums =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; values: Record<string, number> };

const badgeStyles: Record<StockStatus, string> = {
  empty: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200',
  low: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200',
  ok: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200',
  unknown: 'border-slate-300/70 bg-slate-100/80 text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100',
  unconfigured: 'border-slate-300/70 bg-slate-100/80 text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100',
};

export function QuoteStockItem({ item, stock, minimums, onOpenCatalog }: { item: QuoteItem; stock: QuoteStock; minimums: QuoteMinimums; onOpenCatalog: () => void }) {
  const needsCatalog = (!item.sku && !item.blingProductId) || item.notes?.includes('Não encontrado no catálogo do Bling');
  const catalogButton = <button type="button" onClick={onOpenCatalog} className="mt-1 font-semibold underline underline-offset-2">Buscar ou cadastrar no Bling</button>;
  if (stock.status === 'loading') return <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400"><p>Consultando estoque...</p>{needsCatalog && catalogButton}</div>;
  if (stock.status === 'error') return <div className="mt-2 text-[11px] text-slate-700 dark:text-slate-200"><p>Estoque indisponível.</p>{needsCatalog && catalogButton}</div>;
  const match = findQuoteStockProduct(item, stock.products);
  if (match.status !== 'found') {
    const message = match.status === 'ambiguous' ? 'Código não é único no Bling.' : match.status === 'missing' ? 'Produto não encontrado no estoque consultado.' : match.status === 'conflict' ? 'O código informado não corresponde ao ID do produto.' : 'Produto ainda não vinculado ao Bling.';
    return <div className="mt-2 text-[11px] text-slate-700 dark:text-slate-200">
      <p className="flex items-start gap-1.5"><AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" /><span>Estoque indisponível: {message}</span></p>
      {catalogButton}
    </div>;
  }
  const product = match.product;
  const balance = product.balance?.deposits.find((entry) => entry.id === stock.depositId)?.physical;
  const known = typeof balance === 'number' && Number.isFinite(balance);
  const insufficient = known && item.quantity > balance;
  const status = stockStatus(balance, minimums.status === 'ready' ? minimums.values[product.id] : undefined);
  const badgeStatus = status !== 'empty' && insufficient ? 'low' : status;
  const statusLabel = badgeStatus === 'empty' ? 'Sem estoque'
    : insufficient ? 'Quantidade acima do saldo'
    : status === 'low' ? 'Precisa repor'
    : status === 'ok' ? 'Acima do mínimo'
    : status === 'unknown' ? 'Saldo não informado'
    : minimums.status === 'loading' ? 'Consultando mínimo'
    : minimums.status === 'error' ? 'Mínimo indisponível'
    : 'Mínimo não definido';
  const differs = item.description.trim().toLocaleLowerCase('pt-BR') !== product.name.trim().toLocaleLowerCase('pt-BR');
  return <div className="mt-2 text-[11px]">
    <p className={`inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-lg border px-2 py-1 ${badgeStyles[badgeStatus]}`}>
      <Boxes size={13} className="shrink-0" aria-hidden="true" />
      <span>Estoque físico ({stock.depositName}):</span>{' '}
      <strong>{known ? balance.toLocaleString('pt-BR', { maximumFractionDigits: 12 }) : 'Não informado'}</strong>{' '}<span>· {statusLabel}</span>
    </p>
    {insufficient && <p className="mt-1 inline-flex max-w-full items-start gap-1.5 rounded-lg border border-slate-300/70 bg-slate-50 px-2 py-1 font-medium text-slate-700 dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-200"><AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" /><span>Quantidade do item acima do saldo consultado.</span></p>}
    {differs && <p className="mt-1 text-slate-500 dark:text-slate-400">Saldo do Bling: {product.name} · {product.sku || `ID ${product.id}`}</p>}
    {needsCatalog && catalogButton}
  </div>;
}
