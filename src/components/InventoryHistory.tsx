import { useEffect, useState } from 'react';
import { inventoryApi, operationMessage, type StockOperation } from '../inventoryApi';
import { matchesInventoryHistory } from '../inventoryReview';
import type { InventoryStockProduct } from '../inventoryLevels';

export function InventoryHistory({ products, version }: { products: InventoryStockProduct[]; version: number }) {
  const [history, setHistory] = useState<StockOperation[]>([]);
  const [query, setQuery] = useState('');
  const [direction, setDirection] = useState<'' | 'E' | 'S'>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    inventoryApi<{ operations: StockOperation[] }>('history', {}, controller.signal).then((result) => {
      if (!controller.signal.aborted) setHistory(result.operations);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar o histórico.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [version, refresh]);
  const invalidRange = Boolean(from && to && from > to);
  const filtered = invalidRange ? [] : history.filter((operation) => matchesInventoryHistory(operation, products, { query, direction, from, to }));
  return <details className="fm-panel space-y-3 p-5 sm:p-6">
    <summary className="cursor-pointer font-semibold">Últimas 50 movimentações do app</summary>
    <p className="text-xs text-slate-500">Não inclui lançamentos feitos fora do app. Operações interrompidas não são repetidas automaticamente.</p>
    <button type="button" className="fm-secondary disabled:opacity-50" disabled={loading} onClick={() => setRefresh((value) => value + 1)}>{loading ? 'Carregando histórico...' : 'Atualizar histórico'}</button>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <label className="text-sm">Pesquisar histórico<input className="fm-input mt-1 w-full" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Produto, código ou motivo" /></label>
      <label className="text-sm">Tipo<select className="fm-input mt-1 w-full" value={direction} onChange={(event) => { const value = event.target.value; if (value === '' || value === 'E' || value === 'S') setDirection(value); }}><option value="">Todas</option><option value="E">Entrada</option><option value="S">Saída</option></select></label>
      <label className="text-sm">De<input type="date" className="fm-input mt-1 w-full" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label className="text-sm">Até<input type="date" className="fm-input mt-1 w-full" value={to} onChange={(event) => setTo(event.target.value)} /></label>
    </div>
    {invalidRange && <p role="alert" className="text-sm text-red-700 dark:text-red-300">A data inicial deve ser anterior ou igual à data final.</p>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error} Os resultados anteriores podem estar desatualizados.</p>}
    {loading && <p role="status" className="text-sm">Carregando histórico...</p>}
    <ul className="space-y-2">{filtered.map((operation) => <li key={operation.id} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
      <p className="font-semibold">{operation.direction === 'E' ? 'Entrada' : 'Saída'} · {operation.reason}</p>
      <p>{new Date(operation.createdAt).toLocaleString('pt-BR')} · Depósito {operation.depositId} · {operation.id}</p>
      <p>{operationMessage(operation)}</p>
      <ul>{operation.items.map((item) => <li key={item.productId}>{item.name} · {item.quantity} un. · {({ pending: 'não enviado', created: 'confirmado', rejected: 'recusado', unknown: 'sem confirmação — confira no Bling' })[item.status]}{item.movementId ? ` · Lançamento ${item.movementId}` : ''}{item.error ? ` · ${item.error}` : ''}</li>)}</ul>
    </li>)}</ul>
    {!loading && !error && !history.length && <p className="text-sm">Nenhuma movimentação carregada.</p>}
    {!loading && !error && history.length > 0 && !filtered.length && !invalidRange && <p className="text-sm">Nenhuma movimentação encontrada nos últimos 50 registros carregados.</p>}
  </details>;
}
