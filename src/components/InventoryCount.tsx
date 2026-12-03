import { useEffect, useRef, useState } from 'react';
import { inventoryApi, type InventoryRequest, type StockPreview } from '../inventoryApi';
import { parseMinimum, type InventoryStockProduct } from '../inventoryLevels';
import { physicalCountAdjustment } from '../inventoryReview';
import { InventoryMovementReview } from './InventoryMovementReview';
import { InventoryProductPicker } from './InventoryProductPicker';

type CountReview = {
  product: InventoryStockProduct; counted: number; physical: number; depositId: string;
  adjustment: { direction: 'E' | 'S'; quantity: number } | null; note: string;
};

const format = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 3 });

export function InventoryCount({ products, selectedProduct, onChanged, onMovementBusyChange }: {
  products: InventoryStockProduct[]; selectedProduct: { productId: string; sequence: number } | null;
  onChanged: () => void; onMovementBusyChange: (busy: boolean) => void;
}) {
  const [productId, setProductId] = useState('');
  const [count, setCount] = useState('');
  const [note, setNote] = useState('');
  const [review, setReview] = useState<CountReview | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [movementBusy, setMovementBusy] = useState(false);
  const [generation, setGeneration] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    if (!selectedProduct) return;
    setProductId(selectedProduct.productId); setCount(''); setNote(''); setReview(null); setError(''); setGeneration((value) => value + 1);
  }, [selectedProduct]);
  const clearReview = () => { setReview(null); setError(''); };
  const check = async () => {
    if (lock.current) return;
    const product = products.find((entry) => entry.id === productId);
    const counted = parseMinimum(count);
    if (!product || counted === null) {
      setError('Selecione o produto e informe a quantidade contada, de zero a 1 bilhão, com até três casas decimais.');
      return;
    }
    lock.current = true; setChecking(true); onMovementBusyChange(true); setError(''); setReview(null);
    try {
      const input: InventoryRequest = { source: 'manual', direction: 'E', items: [{ productId: product.id, name: product.name, quantity: 1 }] };
      const result = await inventoryApi<{ preview: StockPreview }>('preview', input);
      if (result.preview.items.length !== 1 || result.preview.items[0].productId !== product.id || !result.preview.depositId) throw new Error('A consulta retornou um produto ou depósito inconsistente.');
      const physical = result.preview.items[0].physical;
      if (physical === null || !Number.isFinite(physical)) throw new Error('O saldo físico não foi informado pelo Bling. Confira o saldo antes de ajustar.');
      const adjustment = physicalCountAdjustment(physical, counted);
      setReview({ product, counted, physical, depositId: result.preview.depositId, adjustment, note: note.trim() });
      setGeneration((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível conferir a contagem.');
    } finally { lock.current = false; setChecking(false); onMovementBusyChange(false); }
  };
  const validate = (preview: StockPreview) => {
    if (!review || preview.depositId !== review.depositId || preview.items.length !== 1 || preview.items[0].productId !== review.product.id || preview.items[0].physical !== review.physical) {
      return 'O saldo ou depósito mudou. Faça uma nova conferência da contagem antes de ajustar.';
    }
    return null;
  };
  const input: InventoryRequest | null = review?.adjustment ? {
    source: 'manual', direction: review.adjustment.direction,
    items: [{ productId: review.product.id, name: review.product.name, quantity: review.adjustment.quantity }],
    expectedDepositId: review.depositId, expectedPhysical: review.physical,
    reason: `Contagem física: contado ${format(review.counted)}, saldo anterior ${format(review.physical)}${review.note ? ` · ${review.note}` : ''}`,
  } : null;
  return <section className="fm-panel space-y-4 p-5 sm:p-6" aria-labelledby="inventory-count-title">
    <h2 id="inventory-count-title" className="text-lg font-bold">Contagem física</h2>
    <p className="text-sm text-slate-600 dark:text-slate-300">Informe quantas peças você contou. O app consulta o Bling, mostra a diferença e só envia um ajuste após sua confirmação.</p>
    <fieldset disabled={checking || movementBusy} className="space-y-3">
      <InventoryProductPicker key={selectedProduct?.sequence} products={products} productId={productId} onSelect={(value) => { setProductId(value); clearReview(); }} />
      {productId && <p className="text-xs text-slate-500 dark:text-slate-400">Produto selecionado: {products.find((entry) => entry.id === productId)?.name} · ID {productId}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Quantidade contada<input className="fm-input mt-1 w-full" inputMode="decimal" value={count} onChange={(event) => { setCount(event.target.value); clearReview(); }} placeholder="Ex.: 15" /></label>
        <label className="text-sm">Observação (opcional)<input className="fm-input mt-1 w-full" maxLength={300} value={note} onChange={(event) => { setNote(event.target.value); clearReview(); }} placeholder="Ex.: contagem de dezembro" /></label>
      </div>
      {!products.length && <p className="text-sm">Use “Carregar produtos para movimentar” acima para selecionar os produtos.</p>}
      <button type="button" className="fm-secondary disabled:opacity-50" onClick={() => void check()} disabled={checking || movementBusy}>{checking ? 'Consultando saldo...' : 'Conferir contagem'}</button>
    </fieldset>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {review && <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-700 dark:bg-slate-800/40">
      <p className="font-semibold">{review.product.name} · {review.product.sku || 'sem código'} · ID {review.product.id}</p>
      <p>Depósito físico ID {review.depositId} · Saldo no Bling: <strong>{format(review.physical)}</strong> · Contado: <strong>{format(review.counted)}</strong></p>
      <p>{review.adjustment ? <><strong>{review.adjustment.direction === 'E' ? 'Entrada' : 'Saída'} de {format(review.adjustment.quantity)}</strong> para ajustar a contagem.</> : 'O saldo já corresponde à contagem. Nenhuma movimentação é necessária.'}</p>
      <p className="text-xs text-slate-500 dark:text-slate-400">Evite movimentações simultâneas durante a conferência. O saldo pode mudar mesmo após a última consulta.</p>
    </div>}
    {input && <InventoryMovementReview key={generation} input={input} autoPreview validatePreview={validate}
      beforeSubmit={async () => {
        const result = await inventoryApi<{ preview: StockPreview }>('preview', input);
        const issue = validate(result.preview);
        if (issue) throw new Error(issue);
      }}
      onBusyChange={(value) => { setMovementBusy(value); onMovementBusyChange(value); }}
      onComplete={() => onChanged()} />}
  </section>;
}
