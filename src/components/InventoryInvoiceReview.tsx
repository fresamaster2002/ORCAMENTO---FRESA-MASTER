import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api';
import { readCadastralDocument } from '../cadastralDocument';
import { initialReview, reviewIssues, type InventoryProduct, type InvoiceItem, type ReviewedItem } from '../inventoryReview';
import { InventoryDirectionPicker } from './InventoryDirectionPicker';
import { InventoryMovementReview } from './InventoryMovementReview';

type Invoice = { key: string; number: string; warnings: string[]; items: InvoiceItem[] };

export function InventoryInvoiceReview({ products, page, hasMore, limit, loadProducts, onChanged, onMovementBusyChange }: { products: InventoryProduct[]; page: number; hasMore: boolean; limit: boolean; loadProducts: () => Promise<InventoryProduct[] | null>; onChanged?: () => void; onMovementBusyChange: (busy: boolean) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [direction, setDirection] = useState<'' | 'E' | 'S'>('');
  const [movementFinished, setMovementFinished] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<ReviewedItem[]>([]);
  const [reference, setReference] = useState('');
  const [movementBusy, setMovementBusy] = useState(false);
  const [generation, setGeneration] = useState(0);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const read = async (selectedFile: File | null) => {
    if (request.current) return;
    if (!direction) { setError('Selecione entrada ou saída antes de analisar o documento.'); return; }
    if (!selectedFile) { setError('Selecione uma foto ou PDF da nota.'); return; }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError(''); setInvoice(null); setReview([]); setReference(''); setMovementFinished(false);
    try {
      const document = await readCadastralDocument(selectedFile);
      const catalog = await loadProducts();
      if (controller.signal.aborted) return;
      if (!catalog) throw new Error('Não foi possível carregar o catálogo completo do Bling. Confira a consulta de estoque e tente novamente.');
      const response = await apiFetch('/api/bling/inventory-invoice/read', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ file: { base64: document.base64, mimeType: document.type, fileName: document.name } }),
      });
      const result = await response.json();
      if (!response.ok || !result.success || !result.invoice || !Array.isArray(result.invoice.items)) throw new Error(result.error || 'Não foi possível ler a nota.');
      if (!controller.signal.aborted) {
        setInvoice(result.invoice);
        setReview(initialReview(result.invoice.items, catalog));
        setReference(result.invoice.key || '');
        setGeneration((value) => value + 1);
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Erro ao ler o documento.');
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };
  return <section className="fm-panel space-y-4 p-5 sm:p-6" aria-labelledby="inventory-invoice-title">
    <h2 id="inventory-invoice-title" className="scroll-mt-32 text-lg font-bold">Entrada ou saída por foto ou PDF</h2>
    <p className="text-sm text-slate-600 dark:text-slate-300">Escolha entrada ou saída e envie uma nota, lista, pedido ou foto legível com produtos e quantidades (até 6 MB). O documento será enviado ao serviço Gemini. A IA prepara a leitura; somente sua confirmação registra a movimentação no depósito físico. Não há entrada no Full.</p>
    <InventoryDirectionPicker label="Tipo de movimentação do documento" value={direction} disabled={busy || movementBusy || movementFinished} onChange={(value) => { setDirection(value); setError(''); setGeneration((current) => current + 1); }} />
    {!direction && <p className="text-sm text-slate-600 dark:text-slate-300">Selecione entrada ou saída para anexar o documento.</p>}
    <label className="block text-sm">Foto ou PDF<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" disabled={!direction || busy || movementBusy} onChange={(event) => { const selected = event.target.files?.[0] || null; setFile(selected); setInvoice(null); setReview([]); setError(''); setMovementFinished(false); if (selected) void read(selected); }} className="mt-2 block w-full text-sm" /></label>
    <button type="button" className="fm-secondary disabled:opacity-50" onClick={() => void read(file)} disabled={!direction || busy || movementBusy || !file}>{busy ? 'Consultando produtos e lendo documento...' : 'Ler documento novamente'}</button>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {invoice && direction && <div className="space-y-3">
      <p className="text-sm font-semibold">Prévia de {direction === 'E' ? 'entrada' : 'saída'} — confira produtos e quantidades no original antes de confirmar.</p>
      <p className="break-all text-sm">Número: {invoice.number || 'não identificado'} · Chave: {invoice.key || 'não validada'}</p>
      {invoice.warnings.map((warning, index) => <p key={index} className="text-sm text-amber-700 dark:text-amber-300">{warning}</p>)}
      <p className="text-sm">Produtos com código exatamente igual e único no Bling são selecionados para sua conferência. Se não houver correspondência única, selecione o produto manualmente. Confira todas as quantidades.</p>
      {page === 0 && <p className="text-sm text-amber-700 dark:text-amber-300">Use “Consultar quantidades” para carregar os produtos antes de associá-los.</p>}
      {page > 0 && hasMore && <p className="text-sm text-amber-700 dark:text-amber-300">{limit ? 'Limite de páginas atingido; confira o restante no Bling.' : 'Em “Consultar quantidades”, carregue mais produtos se o item não aparecer na lista.'}</p>}
      <fieldset disabled={movementBusy} className="space-y-3">
      <label className="block text-sm">Referência única do documento / remessa<input className="fm-input mt-1 w-full" maxLength={200} value={reference} onChange={(event) => setReference(event.target.value)} readOnly={Boolean(invoice.key)} placeholder="Chave da NF ou ex.: FULL-2026-12-02-001" /></label>
      <p className="text-xs text-amber-700 dark:text-amber-300">Use a mesma referência ao reenviar o mesmo documento, inclusive em outro formato. O app impede uma segunda movimentação com a mesma referência, mesmo para outro tipo. Sem chave de NF, confira a referência manualmente.</p>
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
      <InventoryMovementReview key={generation} autoPreview input={{
        source: 'document', direction, reason: `Documento / remessa ${reference}`.slice(0, 500), documentReference: reference,
        items: !reviewIssues(review, products).length ? review.map((item) => ({
          productId: item.productId, name: products.find((product) => product.id === item.productId)!.name, quantity: Number(item.quantity.replace(',', '.')),
        })) : [],
      }} onBusyChange={(value) => { setMovementBusy(value); onMovementBusyChange(value); }} onComplete={() => { setMovementFinished(true); onChanged?.(); }} />
    </div>}
  </section>;
}
