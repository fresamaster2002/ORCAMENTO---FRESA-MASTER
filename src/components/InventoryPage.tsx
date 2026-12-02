import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api';
import { normalizeSearch } from '../salesInsights';
import { InventoryInvoiceReview } from './InventoryInvoiceReview';
import { InventoryControls } from './InventoryControls';

type Balance = { physical: number | null; virtual: number | null };
type Product = { id: string; name: string; sku: string; balance: (Balance & { deposits: (Balance & { id: string })[] }) | null };
const amount = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : 'Não informado';

export function InventoryPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [limit, setLimit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [deposit, setDeposit] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const load = async (nextPage: number) => {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setError('');
    try {
      const token = localStorage.getItem('fresa_master_bling_token') || '';
      const response = await apiFetch(`/api/bling/inventory?page=${nextPage}`, { headers: token ? { 'X-Bling-Token': token } : {}, signal: request.signal });
      const data = await response.json();
      if (!response.ok || !data.success || !Array.isArray(data.products) || data.page !== nextPage) throw new Error(data.error || 'Não foi possível consultar o estoque do Bling.');
      if (request.signal.aborted) return;
      setProducts((current) => nextPage === 1 ? data.products : [...current, ...data.products.filter((product: Product) => !current.some((item) => item.id === product.id))]);
      setPage(nextPage); setHasMore(data.hasMore === true); setLimit(data.limitReached === true);
    } catch (failure) {
      if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : 'Falha ao consultar o estoque.');
    } finally {
      if (controller.current === request) { controller.current = null; setBusy(false); }
    }
  };
  const deposits = [...new Set(products.flatMap((product) => product.balance?.deposits.map((item) => item.id) || []))].sort();
  const terms = normalizeSearch(query).split(/\s+/).filter(Boolean);
  const visible = products.filter((product) => terms.every((term) => normalizeSearch(`${product.name} ${product.sku} ${product.id}`).includes(term)));
  return <div className="space-y-6"><section className="fm-panel space-y-4 p-5 sm:p-6" aria-labelledby="inventory-title">
    <h1 id="inventory-title" className="text-xl font-bold">Estoque no Bling</h1>
    <p className="text-sm text-slate-600 dark:text-slate-300">Consulte o saldo do Bling e registre entradas e saídas sem sair do app. Confira o depósito físico: os totais podem incluir o Full ou outros locais.</p>
    <p className="text-sm text-amber-700 dark:text-amber-300">Saldo ausente não significa estoque zero. Toda movimentação exige conferência antes de ser enviada ao Bling.</p>
    <button type="button" className="fm-primary disabled:opacity-50" onClick={() => load(1)} disabled={busy}>{busy && !page ? 'Consultando...' : page ? 'Atualizar estoque' : 'Consultar estoque'}</button>
    {page > 0 && <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Pesquisar produto ou código<input className="fm-input mt-1 w-full" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nome ou SKU" /></label>
        <label className="text-sm">Depósito<select className="fm-input mt-1 w-full" value={deposit} onChange={(event) => setDeposit(event.target.value)}>
          <option value="">Total de todos os depósitos</option>
          {deposits.map((id) => <option key={id} value={id}>Depósito ID {id}</option>)}
        </select></label>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">{visible.length} produtos exibidos · {products.length} carregados · página {page}. {hasMore && !limit ? 'Existem mais páginas; a pesquisa e os depósitos consideram apenas os produtos carregados.' : limit ? 'Limite de páginas atingido; confira o restante no Bling.' : 'Consulta concluída.'}</p>
      <ul className="space-y-2">{visible.map((product) => {
        const balance = deposit ? product.balance?.deposits.find((item) => item.id === deposit) : product.balance;
        return <li key={product.id} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <p className="font-semibold">{product.name}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Código: {product.sku || 'não informado'} · ID {product.id}</p>
          <p className="mt-2 text-sm">Saldo físico: <strong>{amount(balance?.physical)}</strong> · Saldo virtual: <strong>{amount(balance?.virtual)}</strong></p>
        </li>;
      })}</ul>
      {!visible.length && <p className="text-sm">Nenhum produto encontrado nas páginas carregadas.</p>}
      {hasMore && !limit && <button type="button" className="fm-secondary disabled:opacity-50" disabled={busy} onClick={() => load(page + 1)}>{busy ? 'Consultando...' : 'Carregar mais produtos'}</button>}
    </>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </section><InventoryControls products={products} onChanged={() => { void load(1); }} /><InventoryInvoiceReview products={products} page={page} hasMore={hasMore} limit={limit} onChanged={() => { void load(1); }} /></div>;
}
