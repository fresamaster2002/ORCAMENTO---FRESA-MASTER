import { useState } from 'react';
import { matchesInventorySearch } from '../inventoryReview';
import type { InventoryStockProduct } from '../inventoryLevels';

export function InventoryProductPicker({ products, productId, onSelect }: {
  products: InventoryStockProduct[]; productId: string; onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const product = products.find((entry) => entry.id === productId);
  const matched = products.filter((entry) => matchesInventorySearch(entry, query));
  const options = product && !matched.some((entry) => entry.id === product.id) ? [product, ...matched] : matched;
  return <>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Pesquisar produto<input className="fm-input mt-1 w-full" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nome, código ou ID" /></label>
      <label className="text-sm">Fresa / produto do Bling<select className="fm-input mt-1 w-full" value={productId} onChange={(event) => onSelect(event.target.value)}><option value="">Selecione o produto</option>{options.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · {entry.sku || 'sem código'} · ID {entry.id}</option>)}</select></label>
    </div>
    {query && products.length > 0 && <p className="text-xs text-slate-500 dark:text-slate-400">{matched.length ? `${matched.length} produto(s) encontrado(s) nas páginas carregadas.` : 'Nenhum produto encontrado nas páginas carregadas.'} Carregue mais produtos acima se necessário.</p>}
  </>;
}
