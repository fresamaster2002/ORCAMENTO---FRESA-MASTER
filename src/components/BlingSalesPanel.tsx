import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api';
import { formatMoney, normalizeSearch } from '../salesInsights';
import type { QuoteData } from '../types';

interface BlingSale { id: string; number: string; storeNumber: string; date: string; total: number; client: string; document: string; situation: string }

export function BlingSalesPanel({ year, month, quotes }: { year: number; month: number | null; quotes: QuoteData[] }) {
  const [sales, setSales] = useState<BlingSale[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [limit, setLimit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    request.current?.abort();
    setSales([]); setPage(0); setHasMore(false); setLimit(false); setError(''); setBusy(false);
    return () => { request.current?.abort(); };
  }, [year, month]);
  const load = async (nextPage: number) => {
    if (request.current && !request.current.signal.aborted) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError('');
    try {
      const params = new URLSearchParams({ year: String(year), page: String(nextPage), ...(month ? { month: String(month) } : {}) });
      const token = localStorage.getItem('fresa_master_bling_token') || '';
      const response = await apiFetch(`/api/bling/sales?${params}`, { headers: token ? { 'X-Bling-Token': token } : {}, signal: controller.signal });
      const data = await response.json();
      if (!response.ok || !data.success || !Array.isArray(data.sales) || data.page !== nextPage) throw new Error(data.error || 'Não foi possível consultar os pedidos do Bling.');
      if (controller.signal.aborted) return;
      setSales((current) => nextPage === 1 ? data.sales : [...current, ...data.sales.filter((sale: BlingSale) => !current.some((item) => item.id === sale.id))]);
      setPage(nextPage); setHasMore(data.hasMore === true); setLimit(data.limitReached === true);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Falha ao consultar o Bling.');
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };
  const linked = new Set(quotes.map((quote) => String(quote.bling?.orderId || '')).filter(Boolean));
  const unlinked = sales.filter((sale) => !linked.has(sale.id));
  const terms = normalizeSearch(query).split(/\s+/).filter(Boolean);
  const visible = unlinked.filter((sale) => {
    const text = normalizeSearch([sale.client, sale.document, sale.document.replace(/\D/g, ''), sale.number, sale.storeNumber, sale.id].join(' '));
    return terms.every((term) => text.includes(term) || Boolean(term.replace(/\D/g, '')) && /^[\d()./+-]+$/.test(term) && text.includes(term.replace(/\D/g, '')));
  });
  return <section aria-labelledby="bling-sales-title" className="fm-panel space-y-3 p-5 sm:p-6">
    <h2 id="bling-sales-title" className="text-lg font-bold">Pedidos do Bling fora do histórico vinculado</h2>
    <p className="text-sm text-slate-500 dark:text-slate-400">Consulta somente leitura pela data do pedido, incluindo todas as situações. Não são somados aos indicadores nem confirmam pagamento ou emissão. Pedidos com ID já vinculado ao histórico carregado são ocultados; vínculos ausentes podem aparecer novamente.</p>
    <button type="button" onClick={() => load(1)} disabled={busy} className="fm-secondary disabled:opacity-50">{busy && !page ? 'Consultando...' : page ? 'Atualizar consulta' : 'Consultar pedidos do Bling'}</button>
    {page > 0 && <>
      <label className="block text-sm">Pesquisar pedidos do Bling<input value={query} onChange={(event) => setQuery(event.target.value)} className="fm-input mt-1 w-full" placeholder="Cliente, CPF/CNPJ ou número..." /></label>
      <p className="text-xs text-slate-500 dark:text-slate-400">{visible.length} pedidos exibidos · {sales.length} carregados · página {page}. {hasMore && !limit ? 'Ainda há mais páginas para consultar.' : limit ? 'Limite de consulta atingido; confira o restante no Bling.' : 'Fim da consulta.'}</p>
      <ul className="space-y-2">{visible.map((sale) => <li key={sale.id} className="flex flex-wrap justify-between gap-2 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
        <div><p className="font-semibold">{sale.client || 'Cliente não informado'} · Pedido {sale.number || sale.id}</p><p className="text-xs text-slate-500 dark:text-slate-400">{sale.date.split('-').reverse().join('/')} · {sale.document || 'Documento não informado'} · Situação Bling: {sale.situation || 'não informada'}{sale.storeNumber ? ` · Referência: ${sale.storeNumber}` : ''}</p></div>
        <div className="flex items-center gap-3"><strong>{formatMoney(sale.total)}</strong><a target="_blank" rel="noopener noreferrer" href={`https://www.bling.com.br/b/vendas.php#edit/${sale.id}`} className="underline">Abrir no Bling</a></div>
      </li>)}</ul>
      {!visible.length && <p className="text-sm text-slate-500">Nenhum pedido não vinculado encontrado nas páginas carregadas.</p>}
      {hasMore && !limit && <button type="button" onClick={() => load(page + 1)} disabled={busy} className="fm-secondary disabled:opacity-50">{busy ? 'Consultando...' : 'Carregar mais pedidos'}</button>}
    </>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </section>;
}
