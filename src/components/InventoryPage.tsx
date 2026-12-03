import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api';
import { normalizeSearch } from '../salesInsights';
import { inventoryMinimumStore, parseMinimum, physicalInventorySummary, stockStatus, type InventoryStockProduct, type StockStatus } from '../inventoryLevels';
import { supabase } from '../supabase';
import { InventoryInvoiceReview } from './InventoryInvoiceReview';
import { InventoryControls, type PhysicalDeposit } from './InventoryControls';

type Product = InventoryStockProduct;
const amount = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : 'Não informado';
const statusLabels: Record<StockStatus, string> = { unknown: 'Saldo não informado', empty: 'Sem estoque', low: 'Precisa repor', ok: 'Acima do mínimo', unconfigured: 'Mínimo não definido' };

export function InventoryPage({ ownerId = '' }: { ownerId?: string }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [limit, setLimit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [deposit, setDeposit] = useState('');
  const [physicalDeposit, setPhysicalDeposit] = useState<PhysicalDeposit | null>(null);
  const [minimums, setMinimums] = useState<Record<string, number>>({});
  const [minimumsReady, setMinimumsReady] = useState(false);
  const [minimumError, setMinimumError] = useState('');
  const [editing, setEditing] = useState('');
  const [minimumInput, setMinimumInput] = useState('');
  const [savingMinimum, setSavingMinimum] = useState(false);
  const [minimumVersion, setMinimumVersion] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const minimumLock = useRef(false);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    let active = true;
    setMinimumsReady(false); setMinimumError('');
    if (!supabase || !ownerId) {
      setMinimumError('Entre na conta para configurar os mínimos de estoque.');
      return () => { active = false; };
    }
    inventoryMinimumStore(supabase, ownerId).list().then((values) => {
      if (active) { setMinimums(values); setMinimumsReady(true); }
    }).catch((failure: unknown) => {
      if (active) setMinimumError(failure instanceof Error ? failure.message : 'Falha ao carregar os mínimos de estoque.');
    });
    return () => { active = false; };
  }, [ownerId, minimumVersion]);

  const saveMinimum = async (productId: string, remove: boolean) => {
    if (minimumLock.current || !supabase || !ownerId || !minimumsReady) return;
    const minimum = remove ? null : parseMinimum(minimumInput);
    if (!remove && minimum === null) {
      setMinimumError('Informe um mínimo válido, de zero a 1 bilhão, com até três casas decimais.');
      return;
    }
    minimumLock.current = true; setSavingMinimum(true); setMinimumError('');
    try {
      await inventoryMinimumStore(supabase, ownerId).save(productId, minimum);
      setMinimums((current) => {
        const next = { ...current };
        if (minimum === null) delete next[productId]; else next[productId] = minimum;
        return next;
      });
      setEditing('');
    } catch (failure) {
      setMinimumsReady(false);
      setMinimumError(`${failure instanceof Error ? failure.message : 'Falha ao salvar o mínimo de estoque.'} Recarregue os mínimos para conferir o valor salvo.`);
    } finally { minimumLock.current = false; setSavingMinimum(false); }
  };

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
  const physicalBalance = (product: Product) => product.balance?.deposits.find((item) => item.id === physicalDeposit?.id)?.physical;
  const counts = physicalInventorySummary(products, physicalDeposit?.id || '', minimums);
  const stockCurrent = !busy && !error;
  return <div className="space-y-6"><section className="fm-panel space-y-4 p-5 sm:p-6" aria-labelledby="inventory-title">
    <h1 id="inventory-title" className="text-xl font-bold">Estoque no Bling</h1>
    <p className="text-sm text-slate-600 dark:text-slate-300">Consulte o saldo do Bling e registre entradas e saídas sem sair do app. Confira o depósito físico: os totais podem incluir o Full ou outros locais.</p>
    <p className="text-sm text-amber-700 dark:text-amber-300">Saldo ausente não significa estoque zero. Toda movimentação exige conferência antes de ser enviada ao Bling.</p>
    <button type="button" className="fm-primary disabled:opacity-50" onClick={() => load(1)} disabled={busy}>{busy && !page ? 'Consultando...' : page ? 'Atualizar estoque' : 'Consultar estoque'}</button>
    <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700" aria-label="Reposição do estoque físico">
      <h2 className="font-bold">Reposição do estoque físico</h2>
      <p className="text-sm">{physicalDeposit ? `Depósito físico: ${physicalDeposit.name} · ID ${physicalDeposit.id}` : 'Depósito físico não disponível ou não configurado. Confira a configuração abaixo para consultar os alertas.'}</p>
      {page > 0 && !stockCurrent && <p className="text-sm text-amber-700 dark:text-amber-300">Os saldos exibidos são da última consulta concluída e podem estar desatualizados; os alertas ficam indisponíveis até a consulta terminar com sucesso.</p>}
      {page > 0 && physicalDeposit && minimumsReady && stockCurrent && <>
        <p className="mt-2 text-sm"><strong>{counts.empty}</strong> sem estoque · <strong>{counts.low}</strong> precisam repor · <strong>{counts.unknown}</strong> sem saldo informado · <strong>{counts.unconfigured}</strong> sem mínimo definido</p>
        <p className="text-xs text-slate-500">Somente produtos carregados, independentemente da pesquisa. “Sem mínimo” pode incluir produtos sem estoque ou sem saldo informado. “Precisa repor” inclui saldo positivo igual ou menor ao mínimo definido; saldo zero ou negativo é “sem estoque”.</p>
      </>}
      {minimumError && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{minimumError}</p>}
      {!minimumsReady && minimumError && <button type="button" className="fm-secondary mt-2" onClick={() => setMinimumVersion((version) => version + 1)}>Tentar carregar mínimos novamente</button>}
      {!minimumsReady && !minimumError && <p className="text-sm">Carregando mínimos de estoque...</p>}
    </div>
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
        const physical = physicalBalance(product);
        const status = stockStatus(physical, minimums[product.id]);
        return <li key={product.id} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <p className="font-semibold">{product.name}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Código: {product.sku || 'não informado'} · ID {product.id}</p>
          <p className="mt-2 text-sm"><strong>Depósito físico {physicalDeposit ? physicalDeposit.name : 'não configurado'}: {amount(physical)}</strong>
            {physicalDeposit && minimumsReady && stockCurrent && <span> · {statusLabels[status]}</span>}</p>
          <p className="text-sm">Mínimo para reposição: {minimumsReady ? minimums[product.id] === undefined ? 'Não definido' : amount(minimums[product.id]) : 'Indisponível'}</p>
          <p className="text-sm">{deposit ? `Depósito ID ${deposit}` : 'Total de todos os depósitos'} — saldo físico: <strong>{amount(balance?.physical)}</strong> · saldo virtual: <strong>{amount(balance?.virtual)}</strong></p>
          {product.balance && product.balance.deposits.some((item) => item.id !== physicalDeposit?.id) && <details className="text-sm">
            <summary className="cursor-pointer">Outros depósitos</summary>
            <ul>{product.balance.deposits.filter((item) => item.id !== physicalDeposit?.id).map((item) => <li key={item.id}>Depósito ID {item.id}: físico {amount(item.physical)} · virtual {amount(item.virtual)}</li>)}</ul>
          </details>}
          {editing === product.id ? <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="text-sm">Mínimo de {product.name}<input className="fm-input mt-1 block w-28" inputMode="decimal" value={minimumInput} onChange={(event) => setMinimumInput(event.target.value)} /></label>
            <button type="button" className="fm-primary disabled:opacity-50" disabled={savingMinimum || !minimumsReady} onClick={() => void saveMinimum(product.id, false)}>Salvar mínimo</button>
            {minimums[product.id] !== undefined && <button type="button" className="fm-secondary disabled:opacity-50" disabled={savingMinimum || !minimumsReady} onClick={() => void saveMinimum(product.id, true)}>Remover mínimo</button>}
            <button type="button" className="fm-secondary disabled:opacity-50" disabled={savingMinimum} onClick={() => { setEditing(''); if (minimumsReady) setMinimumError(''); }}>Cancelar</button>
          </div> : <button type="button" className="fm-secondary mt-2 disabled:opacity-50" disabled={!minimumsReady || savingMinimum} onClick={() => { setMinimumError(''); setEditing(product.id); setMinimumInput(minimums[product.id] === undefined ? '' : String(minimums[product.id]).replace('.', ',')); }}>Definir mínimo de {product.name}</button>}
        </li>;
      })}</ul>
      {!visible.length && <p className="text-sm">Nenhum produto encontrado nas páginas carregadas.</p>}
      {hasMore && !limit && <button type="button" className="fm-secondary disabled:opacity-50" disabled={busy} onClick={() => load(page + 1)}>{busy ? 'Consultando...' : 'Carregar mais produtos'}</button>}
    </>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </section><InventoryControls products={products} onDepositChange={setPhysicalDeposit} onChanged={() => { void load(1); }} /><InventoryInvoiceReview products={products} page={page} hasMore={hasMore} limit={limit} onChanged={() => { void load(1); }} /></div>;
}
