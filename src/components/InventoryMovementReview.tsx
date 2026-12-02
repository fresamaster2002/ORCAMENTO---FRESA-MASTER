import { useRef, useState } from 'react';
import { inventoryApi, operationMessage, type InventoryRequest, type StockOperation, type StockPreview } from '../inventoryApi';

export function InventoryMovementReview({ input, beforeSubmit, onComplete, onBusyChange }: {
  input: InventoryRequest; beforeSubmit?: () => Promise<void>; onComplete: (operation: StockOperation) => void | Promise<void>;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [preview, setPreview] = useState<StockPreview | null>(null);
  const [allowNegative, setAllowNegative] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [operation, setOperation] = useState<StockOperation | null>(null);
  const lock = useRef(false);
  const operationId = useRef(crypto.randomUUID());
  const reviewedInput = useRef('');
  const currentInput = JSON.stringify(input);
  const validPreview = preview && reviewedInput.current === currentInput;
  const check = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setPreview(null); setConfirmed(false); setAllowNegative(false);
    try {
      const result = await inventoryApi<{ preview: StockPreview }>('preview', input);
      reviewedInput.current = currentInput;
      setPreview(result.preview);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao conferir estoque.'); }
    finally { lock.current = false; setBusy(false); }
  };
  const submit = async () => {
    if (lock.current || !validPreview || !confirmed || preview.warnings.length > 0 && !allowNegative) return;
    lock.current = true; setBusy(true); onBusyChange?.(true); setError('');
    try {
      await beforeSubmit?.();
      const result = await inventoryApi<{ operation: StockOperation }>('movements', {
        ...input, operationId: operationId.current, confirm: true, allowNegative, expectedDepositId: preview.depositId,
      });
      setOperation(result.operation);
      await onComplete(result.operation);
    } catch (cause) {
      setError(`${cause instanceof Error ? cause.message : 'Falha ao registrar movimentação.'} Consulte o histórico antes de repetir. A mesma solicitação não será reenviada se já estiver registrada.`);
    } finally { lock.current = false; setBusy(false); onBusyChange?.(false); }
  };
  return <div className="space-y-3 rounded-xl border border-slate-300 p-4 dark:border-slate-600">
    {!operation && <button type="button" className="fm-secondary disabled:opacity-50" onClick={check} disabled={busy}>{busy ? 'Conferindo...' : 'Conferir saldo e movimentação'}</button>}
    {validPreview && !operation && <>
      <p className="text-sm font-semibold">Depósito físico ID {preview.depositId} · {input.direction === 'E' ? 'Entrada' : 'Saída'}</p>
      <ul className="space-y-1 text-sm">{preview.items.map((item) => <li key={item.productId}>{item.name}: {item.quantity.toLocaleString('pt-BR')} un. · saldo físico: {item.physical === null ? 'não informado' : item.physical.toLocaleString('pt-BR')}</li>)}</ul>
      {preview.warnings.map((warning) => <p key={warning} className="text-sm text-amber-700 dark:text-amber-300">{warning}</p>)}
      {preview.warnings.length > 0 && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={allowNegative} onChange={(event) => setAllowNegative(event.target.checked)} disabled={busy} />Continuar mesmo sem estoque suficiente ou sem saldo informado.</label>}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={busy} />Conferi produtos, quantidades e depósito. Este movimento ainda não foi lançado no Bling.</label>
      <button type="button" className="fm-primary disabled:opacity-50" disabled={busy || !confirmed || preview.warnings.length > 0 && !allowNegative} onClick={submit}>{busy ? 'Registrando...' : input.source === 'approval' ? 'Aprovar pedido e dar baixa' : input.direction === 'E' ? 'Confirmar entrada no Bling' : 'Confirmar saída no Bling'}</button>
    </>}
    {operation && <p role={operation.status === 'completed' ? 'status' : 'alert'} className="text-sm">{operationMessage(operation)} Referência: {operation.id}</p>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </div>;
}
