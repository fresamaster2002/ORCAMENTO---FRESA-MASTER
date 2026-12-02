import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api';
import { readCadastralDocument } from '../cadastralDocument';
import { initialReview, reviewIssues, type InventoryProduct, type InvoiceItem, type ReviewedItem } from '../inventoryReview';
import { InventoryMovementReview } from './InventoryMovementReview';

type Invoice = { key: string; number: string; warnings: string[]; items: InvoiceItem[] };

export function InventoryInvoiceReview({ products, page, hasMore, limit, onChanged }: { products: InventoryProduct[]; page: number; hasMore: boolean; limit: boolean; onChanged?: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<ReviewedItem[]>([]);
  const [reference, setReference] = useState('');
  const [movementBusy, setMovementBusy] = useState(false);
  const [generation, setGeneration] = useState(0);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const read = async () => {
    if (request.current) return;
    if (!file) { setError('Selecione uma foto ou PDF da nota.'); return; }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError(''); setInvoice(null); setReview([]); setReference('');
    try {
      const document = await readCadastralDocument(file);
      if (controller.signal.aborted) return;
      const response = await apiFetch('/api/bling/inventory-invoice/read', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ file: { base64: document.base64, mimeType: document.type, fileName: document.name } }),
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.invoice || !Array.isArray(result.invoice.items)) throw new Error(result.error || 'Não foi possível ler a nota.');
      if (!controller.signal.aborted) {
        setInvoice(result.invoice);
        setReview(initialReview(result.invoice.items));
        setReference(result.invoice.key || '');
        setGeneration((value) => value + 1);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Erro ao ler a nota de remessa.');
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };
  return <section className="fm-panel space-y-4 p-5 sm:p-6" aria-labelledby="inventory-invoice-title">
    <h2 id="inventory-invoice-title" className="text-lg font-bold">Baixa por foto ou PDF / remessa ao Full</h2>
    <p className="text-sm text-slate-600 dark:text-slate-300">Envie uma nota, lista, pedido ou foto legível com produtos e quantidades (até 6 MB). O documento será enviado ao serviço Gemini. A IA prepara a leitura; somente a sua confirmação registra a saída no depósito físico, sem entrada no Full.</p>
    <label className="block text-sm">Foto ou PDF<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" disabled={busy || movementBusy} onChange={(event) => { setFile(event.target.files?.[0] || null); setInvoice(null); setReview([]); setError(''); }} className="mt-2 block w-full text-sm" /></label>
    <button type="button" className="fm-secondary disabled:opacity-50" onClick={read} disabled={busy || movementBusy || !file}>{busy ? 'Lendo documento...' : 'Ler documento com IA'}</button>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {invoice && <div className="space-y-3">
      <p className="text-sm font-semibold">Prévia da leitura — confira produtos e quantidades no original antes de confirmar a baixa.</p>
      <p className="break-all text-sm">Número: {invoice.number || 'não identificado'} · Chave: {invoice.key || 'não validada'}</p>
      {invoice.warnings.map((warning, index) => <p key={index} className="text-sm text-amber-700 dark:text-amber-300">{warning}</p>)}
      <p className="text-sm">Selecione manualmente o produto do Bling e confira a quantidade de cada item. Nenhum produto é escolhido automaticamente.</p>
      {page === 0 && <p className="text-sm text-amber-700 dark:text-amber-300">Use “Consultar estoque” acima para carregar os produtos antes de associá-los.</p>}
      {page > 0 && hasMore && <p className="text-sm text-amber-700 dark:text-amber-300">{limit ? 'Limite de páginas atingido; confira o restante no Bling.' : 'Carregue mais produtos acima se o item não aparecer na lista.'}</p>}
      <fieldset disabled={movementBusy} className="space-y-3">
      <label className="block text-sm">Referência única do documento / remessa<input className="fm-input mt-1 w-full" maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} readOnly={Boolean(invoice.key)} placeholder="Chave da NF ou ex.: FULL-2026-12-02-001" /></label>
      <p className="text-xs text-amber-700 dark:text-amber-300">Use a mesma referência ao reenviar o mesmo documento, inclusive em outro formato. O app impede uma segunda baixa com a mesma referência. Sem chave de NF, confira a referência manualmente.</p>
      <ul className="space-y-2">{invoice.items.map((item, index) => <li key={index} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
        <p className="font-semibold">{item.description || 'Descrição não identificada'}</p>
        <p>Código: {item.sku || 'não identificado'} · Quantidade: {item.quantity === null ? 'não identificada' : item.quantity.toLocaleString('pt-BR')} {item.unit}</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Trecho indicado pela IA: {item.evidence || 'não informado'}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label>Produto do Bling para item {index + 1}
            <select className="fm-input mt-1 w-full" value={review[index]?.productId || ''} onChange={(event) => setReview((current) => current.map((entry, i) => i === index ? { ...entry, productId: event.target.value } : entry))}>
              <option value="">Selecione para conferir</option>
              {products.map((product) => <option key={product.id} value={product.id}>{product.name} · {product.sku || 'sem código'} · ID {product.id}</option>)}
            </select>
          </label>
          <label>Quantidade conferida do item {index + 1}
            <input className="fm-input mt-1 w-full" inputMode="decimal" value={review[index]?.quantity || ''} onChange={(event) => setReview((current) => current.map((entry, i) => i === index ? { ...entry, quantity: event.target.value } : entry))} />
          </label>
        </div>
      </li>)}</ul></fieldset>
      {reviewIssues(review, products).map((issue) => <p key={issue} className="text-sm text-amber-700 dark:text-amber-300">{issue}</p>)}
      <InventoryMovementReview key={generation} input={{
        source: 'document', direction: 'S', reason: `Documento / remessa ${reference}`.slice(0, 500), documentReference: reference,
        items: !reviewIssues(review, products).length ? review.map((item) => ({
          productId: item.productId, name: products.find((product) => product.id === item.productId)!.name, quantity: Number(item.quantity.replace(',', '.')),
        })) : [],
      }} onBusyChange={setMovementBusy} onComplete={() => onChanged?.()} />
    </div>}
  </section>;
}
