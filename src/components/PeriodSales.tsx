import { useMemo, useState } from 'react';
import { Search, ShoppingBag } from 'lucide-react';
import type { QuoteData } from '../types';
import { filterSalesProducts, formatMoney, periodSalesCustomers, quoteDate, salesCsv, searchCustomers } from '../salesInsights';
import { quoteStatusLabels } from '../quoteWorkspaceTools';

interface Props {
  period: QuoteData[];
  periodLabel: string;
  onOpen?: (quote: QuoteData) => void;
}

export function PeriodSales({ period, periodLabel, onOpen }: Props) {
  const [query, setQuery] = useState('');
  const [product, setProduct] = useState('');
  const [status, setStatus] = useState<QuoteData['status'] | 'all'>('approved');
  const customers = useMemo(() => periodSalesCustomers(period, '', status), [period, status]);
  const visible = useMemo(() => filterSalesProducts(searchCustomers(customers, query), product), [customers, query, product]);
  const approvedCount = period.filter((quote) => status === 'all' || quote.status === status).length;
  const visibleSales = visible.reduce((count, customer) => count + customer.quotes.length, 0);
  const download = () => {
    const rows = visible.flatMap((customer) => customer.quotes);
    const url = URL.createObjectURL(new Blob([salesCsv(rows)], { type: 'text/csv;charset=utf-8' }));
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = 'fresa-master-vendas.csv';
      link.click();
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  };

  return <section aria-labelledby="period-sales-title" className="fm-panel space-y-4 p-5 sm:p-6">
    <div>
      <h2 id="period-sales-title" className="flex items-center gap-2 text-lg font-bold"><ShoppingBag className="h-5 w-5 text-indigo-500" />Vendas e clientes do período</h2>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Orçamentos em {periodLabel}, pela data do orçamento. Inicialmente mostra aprovados; altere a situação para consultar outros. Não inclui vendas que existam apenas no Bling.</p>
    </div>
    <label className="fm-input flex items-center gap-3">
      <Search className="h-5 w-5 shrink-0 text-indigo-500" />
      <span className="sr-only">Pesquisar clientes e vendas do período</span>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nome, CPF/CNPJ, telefone, e-mail ou orçamento..." className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none" />
    </label>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Produto ou SKU<input value={product} onChange={(event) => setProduct(event.target.value)} className="fm-input mt-1 w-full" placeholder="Pesquisar produto..." /></label>
      <label className="text-sm">Situação<select value={status} onChange={(event) => { const value = event.target.value; if (value === 'all' || value === 'approved' || value === 'draft' || value === 'sent' || value === 'rejected') setStatus(value); }} className="fm-input mt-1 w-full"><option value="all">Todas as situações</option>{Object.entries(quoteStatusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    </div>
    <p aria-live="polite" className="text-sm text-slate-500 dark:text-slate-400">
      {visible.length} de {customers.length} clientes · {visibleSales} de {approvedCount} {status === 'approved' ? 'vendas aprovadas' : 'orçamentos'}
    </p>
    <button type="button" onClick={download} disabled={!visibleSales} className="fm-secondary disabled:opacity-50">Exportar resultados em CSV</button>
    <p className="text-xs text-slate-500 dark:text-slate-400">O CSV contém dados dos clientes sem criptografia. Guarde em local protegido; use o backup criptografado para recuperação.</p>
    <p className="text-xs text-slate-500 dark:text-slate-400">Sem CPF/CNPJ, clientes são agrupados por nome e contato; vendas sem identificação aparecem separadamente.</p>
    {!approvedCount ? <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">{status === 'approved' ? 'Nenhuma venda aprovada neste período.' : 'Nenhum orçamento nesta situação e período.'}</p>
      : !visible.length ? <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">Nenhum cliente ou orçamento corresponde à pesquisa neste período.</p>
      : <ul className="space-y-3">
        {visible.map((customer) => {
          const validAmounts = customer.quotes.filter((quote) => Number.isFinite(quote.financials.totalAmount) && quote.financials.totalAmount >= 0);
          const total = validAmounts.reduce((sum, quote) => sum + quote.financials.totalAmount, 0);
          return <li key={customer.key} className="min-w-0 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="break-words font-bold">{customer.client.name || customer.client.company || customer.client.tradeName || 'Cliente não identificado'}</h3>
                <p className="mt-1 break-words text-xs text-slate-500 dark:text-slate-400">{customer.client.document || 'Sem CPF/CNPJ'}{customer.client.phone ? ` · ${customer.client.phone}` : ''}</p>
              </div>
              <p className="text-sm font-semibold">{customer.quotes.length} {customer.quotes.length === 1 ? 'venda' : 'vendas'} · {formatMoney(total)}</p>
            </div>
            {validAmounts.length !== customer.quotes.length && <p role="alert" className="mt-2 text-xs text-amber-700 dark:text-amber-300">Valor inválido não incluído no total deste cliente.</p>}
            <ul className="mt-3 space-y-2">
              {customer.quotes.map((quote) => <li key={quote.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800">
                <div className="min-w-0">
                  <p className="break-words font-semibold">{quote.id} · {quoteDate(quote)?.split('-').reverse().join('/')}</p>
                  {status !== 'approved' && <p className="text-xs">{quoteStatusLabels[quote.status]}</p>}
                  <p className="mt-1 break-words text-xs text-slate-500 dark:text-slate-400">{quote.items.length ? quote.items.map((item) => `${item.quantity} × ${item.description}`).join(' · ') : 'Sem itens informados'}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold">{Number.isFinite(quote.financials.totalAmount) && quote.financials.totalAmount >= 0 ? formatMoney(quote.financials.totalAmount) : 'Valor inválido'}</span>
                  {onOpen && <button type="button" onClick={() => onOpen(quote)} aria-label={`Abrir orçamento ${quote.id}`} className="rounded-lg border border-indigo-300 px-3 py-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300">Abrir orçamento</button>}
                </div>
              </li>)}
            </ul>
          </li>;
        })}
      </ul>}
  </section>;
}
