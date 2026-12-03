import { useEffect, useRef, useState } from 'react';
import { ArrowDownUp, Boxes, ClipboardCheck, FileText, RefreshCw, Search } from 'lucide-react';
import { apiFetch } from '../api';
import { matchesInventorySearch } from '../inventoryReview';
import { inventoryMinimumStore, matchesInventoryFilter, parseMinimum, physicalInventorySummary, stockStatus, type InventoryFilter, type InventoryStockProduct, type StockStatus } from '../inventoryLevels';
import { supabase } from '../supabase';
import { InventoryInvoiceReview } from './InventoryInvoiceReview';
import { InventoryControls, type InventoryShortcut, type PhysicalDeposit } from './InventoryControls';
import { InventoryCount } from './InventoryCount';
import { InventoryHistory } from './InventoryHistory';

type Product = InventoryStockProduct;
const amount = (value: number | null | undefined) => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('pt-BR', { maximumFractionDigits: 3 }) : 'Não informado';
const statusLabels: Record<StockStatus, string> = { unknown: 'Saldo não informado', empty: 'Sem estoque', low: 'Precisa repor', ok: 'Acima do mínimo', unconfigured: 'Mínimo não definido' };
const statusStyles: Record<StockStatus, string> = {
  empty: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200',
  low: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  ok: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  unknown: 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
  unconfigured: 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200',
};

export function InventoryPage({ ownerId = '' }: { ownerId?: string }) {
  const [view, setView] = useState<'consult' | 'move'>('consult');
  const [movementMethod, setMovementMethod] = useState<'manual' | 'document' | 'count'>('manual');
  const [movementBusy, setMovementBusy] = useState(false);
  const [shortcut, setShortcut] = useState<InventoryShortcut | null>(null);
  const [countShortcut, setCountShortcut] = useState<{ productId: string; sequence: number } | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const shortcutSequence = useRef(0);
  const [products, setProducts] = useState<Product[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [limit, setLimit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [deposit, setDeposit] = useState('');
  const [filter, setFilter] = useState<InventoryFilter>('all');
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

  const load = async (nextPage: number, all = false): Promise<Product[] | null> => {
    if (controller.current) return null;
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setError('');
    try {
      const token = localStorage.getItem('fresa_master_bling_token') || '';
      let currentPage = nextPage;
      const loaded: Product[] = [];
      while (true) {
        const response = await apiFetch(`/api/bling/inventory?page=${currentPage}`, { headers: token ? { 'X-Bling-Token': token } : {}, signal: request.signal });
        const data = await response.json();
        if (!response.ok || !data.success || !Array.isArray(data.products) || data.page !== currentPage) throw new Error(data.error || 'Não foi possível consultar o estoque do Bling.');
        if (request.signal.aborted) return null;
        const pageProducts: Product[] = data.products;
        const firstPage = currentPage === 1;
        loaded.push(...pageProducts.filter((product) => !loaded.some((item) => item.id === product.id)));
        setProducts((current) => firstPage ? pageProducts : [...current, ...pageProducts.filter((product) => !current.some((item) => item.id === product.id))]);
        setPage(currentPage); setHasMore(data.hasMore === true); setLimit(data.limitReached === true);
        if (!all || !data.hasMore) return loaded;
        if (data.limitReached) throw new Error('Limite de páginas atingido. Confira os produtos no Bling antes de associá-los à nota.');
        currentPage += 1;
      }
    } catch (failure) {
      if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : 'Falha ao consultar o estoque.');
      return null;
    } finally {
      if (controller.current === request) { controller.current = null; setBusy(false); }
    }
  };
  const deposits = [...new Set(products.flatMap((product) => product.balance?.deposits.map((item) => item.id) || []))].sort();
  const physicalBalance = (product: Product) => product.balance?.deposits.find((item) => item.id === physicalDeposit?.id)?.physical;
  const counts = physicalInventorySummary(products, physicalDeposit?.id || '', minimums);
  const stockCurrent = !busy && !error;
  const showStatus = page > 0 && Boolean(physicalDeposit) && minimumsReady && stockCurrent;
  const visible = products.filter((product) =>
    matchesInventorySearch(product, query)
    && (!showStatus || matchesInventoryFilter(product, filter, physicalDeposit?.id || '', minimums)));
  const summary: { filter: Exclude<InventoryFilter, 'all'>; label: string; value: number; color: string }[] = [
    { filter: 'empty', label: 'Sem estoque', value: counts.empty, color: 'text-rose-700 dark:text-rose-300' },
    { filter: 'low', label: 'Precisam repor', value: counts.low, color: 'text-amber-700 dark:text-amber-300' },
    { filter: 'unknown', label: 'Saldo não informado', value: counts.unknown, color: 'text-slate-700 dark:text-slate-200' },
    { filter: 'unconfigured', label: 'Sem mínimo definido', value: counts.unconfigured, color: 'text-slate-700 dark:text-slate-200' },
  ];
  const minimumEditor = (product: Product) => editing === product.id ? <div className="flex flex-wrap items-end gap-2">
    <label className="text-xs font-medium">Mínimo de {product.name}<input className="fm-input mt-1 block w-24" inputMode="decimal" value={minimumInput} onChange={(event) => setMinimumInput(event.target.value)} /></label>
    <button type="button" className="fm-primary" disabled={savingMinimum || !minimumsReady} onClick={() => void saveMinimum(product.id, false)}>Salvar mínimo</button>
    {minimums[product.id] !== undefined && <button type="button" className="fm-secondary" disabled={savingMinimum || !minimumsReady} onClick={() => void saveMinimum(product.id, true)}>Remover mínimo</button>}
    <button type="button" className="fm-secondary" disabled={savingMinimum} onClick={() => { setEditing(''); if (minimumsReady) setMinimumError(''); }}>Cancelar</button>
  </div> : <button type="button" className="fm-secondary" disabled={!minimumsReady || savingMinimum} onClick={() => { setMinimumError(''); setEditing(product.id); setMinimumInput(minimums[product.id] === undefined ? '' : String(minimums[product.id]).replace('.', ',')); }}>Definir mínimo<span className="sr-only"> de {product.name}</span></button>;
  const otherDeposits = (product: Product) => product.balance && product.balance.deposits.some((item) => item.id !== physicalDeposit?.id) && <details className="mt-2 text-xs text-slate-600 dark:text-slate-300">
    <summary className="cursor-pointer font-medium">Outros depósitos</summary>
    <ul className="mt-1 space-y-1">{product.balance.deposits.filter((item) => item.id !== physicalDeposit?.id).map((item) => <li key={item.id}>Depósito ID {item.id}: físico {amount(item.physical)} · virtual {amount(item.virtual)}</li>)}</ul>
  </details>;
  const badge = (product: Product) => showStatus ? <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusStyles[stockStatus(physicalBalance(product), minimums[product.id])]}`}>{statusLabels[stockStatus(physicalBalance(product), minimums[product.id])]}</span> : <span className="text-xs text-slate-500 dark:text-slate-400">Indisponível</span>;
  const minimum = (product: Product) => minimumsReady ? minimums[product.id] === undefined ? 'Não definido' : amount(minimums[product.id]) : 'Indisponível';
  const selectedBalance = (product: Product) => deposit ? product.balance?.deposits.find((item) => item.id === deposit) : product.balance;
  const startProductAction = (product: Product, action: 'E' | 'S' | 'count') => {
    if (movementBusy) return;
    const sequence = ++shortcutSequence.current;
    if (action === 'count') { setCountShortcut({ productId: product.id, sequence }); setMovementMethod('count'); }
    else { setShortcut({ productId: product.id, direction: action, sequence }); setMovementMethod('manual'); }
    setView('move');
    requestAnimationFrame(() => document.getElementById('inventory-method-title')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  const productActions = (product: Product) => <div className="flex flex-wrap gap-2">
    <button type="button" className="fm-secondary" disabled={movementBusy} aria-label={`Entrada de ${product.name}, ID ${product.id}`} onClick={() => startProductAction(product, 'E')}>Entrada</button>
    <button type="button" className="fm-secondary" disabled={movementBusy} aria-label={`Saída de ${product.name}, ID ${product.id}`} onClick={() => startProductAction(product, 'S')}>Saída</button>
    <button type="button" className="fm-secondary" disabled={movementBusy} aria-label={`Contagem de ${product.name}, ID ${product.id}`} onClick={() => startProductAction(product, 'count')}>Contagem</button>
  </div>;
  const productDetails = (product: Product) => <details className="mt-2 text-xs text-slate-600 dark:text-slate-300">
    <summary className="cursor-pointer font-semibold">Detalhes e mínimo</summary>
    <div className="mt-2 space-y-2">
      <p>Mínimo: {minimum(product)}</p>
      <p>{deposit ? `Depósito ID ${deposit}` : 'Total de todos os depósitos'} · Físico: {amount(selectedBalance(product)?.physical)} · Virtual: {amount(selectedBalance(product)?.virtual)}</p>
      {otherDeposits(product)}{minimumEditor(product)}
    </div>
  </details>;
  const emptyMessage = !page ? busy ? 'Consultando produtos e saldos no Bling...' : 'Consulte o estoque para visualizar seus produtos.' : 'Nenhum produto encontrado nas páginas carregadas.';

  return <div className="space-y-6"><section className="fm-panel space-y-5 p-5 sm:p-6" aria-labelledby="inventory-title">
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-indigo-50 p-3 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300"><Boxes size={24} aria-hidden="true" /></span>
        <div><p className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-300">Gestão de estoque</p>
          <h1 id="inventory-title" className="text-xl font-bold sm:text-2xl">Estoque no Bling</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Escolha o que deseja fazer.</p>
        </div>
      </div>
      <div role="group" aria-label="Áreas do estoque" className="grid gap-3 sm:grid-cols-2">
        <button type="button" aria-pressed={view === 'consult'} aria-controls="inventory-consult" disabled={movementBusy} onClick={() => setView('consult')} className={`flex items-center gap-3 rounded-xl border p-4 text-left disabled:opacity-50 ${view === 'consult' ? 'border-indigo-500 bg-indigo-50 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-200' : 'border-slate-200 hover:border-indigo-400 dark:border-slate-700'}`}>
          <Boxes size={22} aria-hidden="true" /><span><strong className="block">Consultar quantidades</strong><span className="text-xs">Veja quantas fresas tem em estoque</span></span>
        </button>
        <button type="button" aria-pressed={view === 'move'} aria-controls="inventory-move" disabled={movementBusy} onClick={() => setView('move')} className={`flex items-center gap-3 rounded-xl border p-4 text-left disabled:opacity-50 ${view === 'move' ? 'border-indigo-500 bg-indigo-50 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-200' : 'border-slate-200 hover:border-indigo-400 dark:border-slate-700'}`}>
          <ArrowDownUp size={22} aria-hidden="true" /><span><strong className="block">Movimentar estoque</strong><span className="text-xs">Registrar entrada ou saída</span></span>
        </button>
      </div>
  </section>
  <div id="inventory-consult" hidden={view !== 'consult'}><section className="fm-panel space-y-6 p-5 sm:p-6" aria-labelledby="inventory-consult-title">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div><h2 id="inventory-consult-title" className="text-lg font-bold">Consultar quantidades</h2><p className="text-sm text-slate-600 dark:text-slate-300">Confira produtos, saldos e reposição.</p></div>
      <button type="button" className="fm-primary inline-flex items-center gap-2" onClick={() => void load(1)} disabled={busy}><RefreshCw size={15} aria-hidden="true" />{busy ? 'Consultando...' : page ? 'Atualizar estoque' : 'Consultar estoque'}</button>
    </div>
    <div className="space-y-3" aria-label="Reposição do estoque físico">
      <div><h2 className="font-bold">Reposição do estoque físico</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">{physicalDeposit ? `Depósito físico: ${physicalDeposit.name} · ID ${physicalDeposit.id}` : 'Depósito físico não disponível ou não configurado. Confira a configuração em Movimentar estoque para consultar os alertas.'}</p></div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{summary.map((item) => <button key={item.filter} type="button" aria-pressed={showStatus && filter === item.filter} disabled={!showStatus} onClick={() => setFilter(filter === item.filter ? 'all' : item.filter)} className={`rounded-xl border p-4 text-left transition-colors disabled:cursor-not-allowed ${showStatus && filter === item.filter ? 'border-indigo-500 ring-2 ring-indigo-500/20' : 'border-slate-200 dark:border-slate-700'} bg-slate-50 hover:border-indigo-400 dark:bg-slate-800/40`}>
        <span className="block text-xs font-medium text-slate-600 dark:text-slate-300">{item.label}</span>
        <span className={`mt-1 block text-2xl font-bold ${item.color}`}>{showStatus ? item.value : '—'}</span>
      </button>)}</div>
      <p className="text-xs text-slate-500 dark:text-slate-400">Os indicadores consideram apenas os produtos carregados e o depósito físico, independentemente da pesquisa. “Sem mínimo” também pode incluir produtos sem estoque ou sem saldo informado.</p>
      {page > 0 && !stockCurrent && <p className="text-sm text-amber-700 dark:text-amber-300">Os saldos exibidos são da última consulta concluída e podem estar desatualizados; os alertas ficam indisponíveis até a consulta terminar com sucesso.</p>}
      {minimumError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{minimumError}</p>}
      {!minimumsReady && minimumError && <button type="button" className="fm-secondary" onClick={() => setMinimumVersion((version) => version + 1)}>Tentar carregar mínimos novamente</button>}
      {!minimumsReady && !minimumError && <p className="text-sm">Carregando mínimos de estoque...</p>}
    </div>
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="text-lg font-bold">Produtos em estoque</h2><p className="text-sm text-slate-600 dark:text-slate-300">Pesquise por nome, código ou ID. Selecione um indicador acima para filtrar.</p></div>
        {showStatus && filter !== 'all' && <button type="button" className="fm-secondary" onClick={() => setFilter('all')}>Mostrar todos os produtos</button>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">Pesquisar produto ou código<span className="relative mt-1 block"><Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input className="fm-input w-full !pl-10" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nome, código ou ID" /></span></label>
        <label className="text-sm font-medium">Saldo nos detalhes<select className="fm-input mt-1 w-full" value={deposit} onChange={(event) => setDeposit(event.target.value)}>
          <option value="">Total de todos os depósitos</option>
          {deposits.map((id) => <option key={id} value={id}>Depósito ID {id}</option>)}
        </select></label>
      </div>
      {page > 0 && <p className="text-xs text-slate-500 dark:text-slate-400">{visible.length} produtos exibidos · {products.length} carregados · página {page}. {hasMore && !limit ? 'Existem mais páginas; pesquisa, filtros e depósitos consideram apenas os produtos carregados.' : limit ? 'Limite de páginas atingido; confira o restante no Bling.' : 'Consulta concluída.'}</p>}
      <div className="hidden overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 md:block">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Produtos e saldos de estoque</caption>
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600 dark:bg-slate-800 dark:text-slate-300"><tr>
            <th scope="col" className="p-3">Produto / código</th><th scope="col" className="p-3">Depósito físico</th><th scope="col" className="p-3">Situação</th><th scope="col" className="p-3">Movimentar</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-700">{visible.map((product) => <tr key={product.id}>
            <td className="min-w-52 p-3 align-top"><p className="font-semibold">{product.name}</p><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Código: {product.sku || 'não informado'} · ID {product.id}</p>{productDetails(product)}</td>
            <td className="p-3 align-top"><strong>{amount(physicalBalance(product))}</strong><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{physicalDeposit?.name || 'Não configurado'}</p></td>
            <td className="p-3 align-top">{badge(product)}</td>
            <td className="p-3 align-top">{productActions(product)}</td>
          </tr>)}
          {!visible.length && <tr><td colSpan={4} className="p-6 text-center text-slate-500 dark:text-slate-400">{emptyMessage}</td></tr>}</tbody>
        </table>
      </div>
      <div className="space-y-3 md:hidden">{visible.map((product) => <article key={product.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{product.name}</h3><p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Código: {product.sku || 'não informado'} · ID {product.id}</p></div>{badge(product)}</div>
        <dl className="mt-4 text-sm"><div><dt className="text-xs text-slate-500 dark:text-slate-400">Depósito físico {physicalDeposit?.name || 'não configurado'}</dt><dd className="mt-1 font-semibold">{amount(physicalBalance(product))}</dd></div></dl>
        <div className="mt-3">{productActions(product)}</div>{productDetails(product)}
      </article>)}
      {!visible.length && <p className="rounded-xl border border-slate-200 p-5 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">{emptyMessage}</p>}</div>
      {hasMore && !limit && <button type="button" className="fm-secondary" disabled={busy} onClick={() => void load(page + 1)}>{busy ? 'Consultando...' : 'Carregar mais produtos'}</button>}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      <p className="text-xs text-slate-500 dark:text-slate-400">Saldo ausente não significa estoque zero. Os totais podem incluir o Full ou outros depósitos. Toda movimentação exige conferência antes do envio ao Bling.</p>
    </div>
  </section></div>
  <div id="inventory-move" hidden={view !== 'move'} className="space-y-6">
    <section className="fm-panel space-y-4 p-5 sm:p-6" aria-labelledby="inventory-method-title">
      <div><h2 id="inventory-method-title" className="scroll-mt-32 text-lg font-bold">Como deseja movimentar?</h2><p className="text-sm text-slate-600 dark:text-slate-300">Escolha a forma de registrar entrada ou saída.</p></div>
      <div role="group" aria-label="Forma de movimentação" className="grid gap-3 sm:grid-cols-3">
        <button type="button" aria-pressed={movementMethod === 'manual'} aria-controls="inventory-manual" disabled={movementBusy} onClick={() => setMovementMethod('manual')} className={`flex items-center gap-3 rounded-xl border p-4 text-left disabled:opacity-50 ${movementMethod === 'manual' ? 'border-indigo-500 bg-indigo-50 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-200' : 'border-slate-200 hover:border-indigo-400 dark:border-slate-700'}`}>
          <ArrowDownUp size={20} aria-hidden="true" /><span><strong className="block">Movimentação manual</strong><span className="text-xs">Selecione o produto e a quantidade</span></span>
        </button>
        <button type="button" aria-pressed={movementMethod === 'document'} aria-controls="inventory-document" disabled={movementBusy} onClick={() => setMovementMethod('document')} className={`flex items-center gap-3 rounded-xl border p-4 text-left disabled:opacity-50 ${movementMethod === 'document' ? 'border-indigo-500 bg-indigo-50 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-200' : 'border-slate-200 hover:border-indigo-400 dark:border-slate-700'}`}>
          <FileText size={20} aria-hidden="true" /><span><strong className="block">Foto ou PDF com IA</strong><span className="text-xs">Leia o documento e confira os itens</span></span>
        </button>
        <button type="button" aria-pressed={movementMethod === 'count'} aria-controls="inventory-count" disabled={movementBusy} onClick={() => setMovementMethod('count')} className={`flex items-center gap-3 rounded-xl border p-4 text-left disabled:opacity-50 ${movementMethod === 'count' ? 'border-indigo-500 bg-indigo-50 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-200' : 'border-slate-200 hover:border-indigo-400 dark:border-slate-700'}`}>
          <ClipboardCheck size={20} aria-hidden="true" /><span><strong className="block">Contagem física</strong><span className="text-xs">Compare com o que foi contado</span></span>
        </button>
      </div>
      {movementMethod !== 'document' && (!page || hasMore && !limit) && <button type="button" className="fm-secondary" disabled={busy || movementBusy} onClick={() => void load(page ? page + 1 : 1)}>{busy ? 'Consultando produtos...' : page ? 'Carregar mais produtos' : 'Carregar produtos para movimentar'}</button>}
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    </section>
    <div id="inventory-manual" hidden={movementMethod !== 'manual'}><InventoryControls products={products} shortcut={shortcut} onMovementBusyChange={setMovementBusy} onDepositChange={setPhysicalDeposit} onChanged={() => { setHistoryVersion((value) => value + 1); void load(1); }} /></div>
    <div id="inventory-document" hidden={movementMethod !== 'document'}><InventoryInvoiceReview products={products} page={page} hasMore={hasMore} limit={limit} loadProducts={() => load(1, true)} onMovementBusyChange={setMovementBusy} onChanged={() => { setHistoryVersion((value) => value + 1); void load(1); }} /></div>
    <div id="inventory-count" hidden={movementMethod !== 'count'}><InventoryCount products={products} selectedProduct={countShortcut} onMovementBusyChange={setMovementBusy} onChanged={() => { setHistoryVersion((value) => value + 1); void load(1); }} /></div>
    <InventoryHistory products={products} version={historyVersion} />
  </div></div>;
}
