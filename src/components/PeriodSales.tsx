import { useMemo, useState } from 'react';
import { Search, ShoppingBag } from 'lucide-react';
import type { QuoteData } from '../types';
import { formatMoney, periodSalesCustomers, quoteDate, searchCustomers } from '../salesInsights';

interface Props {
  period: QuoteData[];
  periodLabel: string;
  onOpen?: (quote: QuoteData) => void;
}

export function PeriodSales({ period, periodLabel, onOpen }: Props) {
  const [query, setQuery] = useState('');
  const customers = useMemo(() => periodSalesCustomers(period, ''), [period]);
  const visible = useMemo(() => searchCustomers(customers, query), [customers, query]);
  const approvedCount = period.filter((quote) => quote.status === 'approved').length;
  const visibleSales = visible.reduce((count, customer) => count + customer.quotes.length, 0);

  return <section aria-labelledby="period-sales-title" className="fm-panel space-y-4 p-5 sm:p-6">
    <div>
      <h2 id="period-sales-title" className="flex items-center gap-2 text-lg font-bold"><ShoppingBag className="h-5 w-5 text-indigo-500" />Vendas e clientes do período</h2>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Orçamentos aprovados em {periodLabel}, pela data do orçamento. Não inclui vendas que existam apenas no Bling.</p>
    </div>
    <label className="fm-input flex items-center gap-3">
      <Search className="h-5 w-5 shrink-0 text-indigo-500" />
      <span className="sr-only">Pesquisar clientes e vendas do período</span>
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nome, CPF/CNPJ, telefone, e-mail ou orçamento..." className="min-w-0 flex-1 bg-transparent py-1 text-sm outline-none" />
    </label>
    <p aria-live="polite" className="text-sm text-slate-500 dark:text-slate-400">
      {visible.length} de {customers.length} clientes · {visibleSales} de {approvedCount} vendas aprovadas
    </p>
    <p className="text-xs text-slate-500 dark:text-slate-400">Sem CPF/CNPJ, clientes são agrupados por nome e contato; vendas sem identificação aparecem separadamente.</p>
    {!approvedCount ? <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">Nenhuma venda aprovada neste período.</p>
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
