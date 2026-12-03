import { useEffect, useRef, useState } from 'react';
import { inventoryApi, operationMessage, type InventoryRequest, type StockOperation, type StockPreview } from '../inventoryApi';
import { estimatedStockBalance, matchesDocumentMovement } from '../inventoryReview';

const formatQuantity = (value: number | null) => {
  if (value === null) return 'Não informado';
  const formatted = value.toLocaleString('pt-BR', { maximumFractionDigits: 12 });
  return value !== 0 && formatted === '0' ? String(value).replace('.', ',') : formatted;
};

export function InventoryMovementReview({ input, beforeSubmit, validatePreview, onComplete, onBusyChange, autoPreview = false }: {
  input: InventoryRequest; beforeSubmit?: () => Promise<void>; onComplete: (operation: StockOperation) => void | Promise<void>;
  validatePreview?: (preview: StockPreview) => string | null;
  onBusyChange?: (busy: boolean) => void; autoPreview?: boolean;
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
  const direction = input.source === 'approval' ? 'S' : input.direction;
  const validPreview = preview && reviewedInput.current === currentInput;
  const previewIssue = validPreview ? validatePreview?.(preview) : null;
  const check = async () => {
    if (lock.current) return;
    lock.current = true; reviewedInput.current = currentInput; setBusy(true); setError(''); setPreview(null); setConfirmed(false); setAllowNegative(false);
    try {
      const result = await inventoryApi<{ preview: StockPreview }>('preview', input);
      setPreview(result.preview);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao conferir estoque.'); }
    finally { lock.current = false; setBusy(false); }
  };
  useEffect(() => {
    if (autoPreview && input.items?.length && (input.source !== 'document' || input.documentReference?.trim()) && !operation && !busy && reviewedInput.current !== currentInput) void check();
  }, [autoPreview, currentInput, busy, operation]);
  const submit = async () => {
    if (lock.current || !validPreview || previewIssue || !confirmed || preview.warnings.length > 0 && !allowNegative) return;
    lock.current = true; setBusy(true); onBusyChange?.(true); setError('');
    try {
      await beforeSubmit?.();
      const result = await inventoryApi<{ operation: StockOperation }>('movements', {
        ...input, operationId: operationId.current, confirm: true, allowNegative, expectedDepositId: preview.depositId,
      });
      if (input.source === 'document' && !matchesDocumentMovement(input.direction, input.items, result.operation, preview.depositId)) {
        throw new Error('Esta referência já possui movimentação com outro tipo, depósito, produtos ou quantidades. Confira o histórico antes de qualquer ajuste.');
      }
      setOperation(result.operation);
      await onComplete(result.operation);
    } catch (cause) {
      setError(`${cause instanceof Error ? cause.message : 'Falha ao registrar movimentação.'} Consulte o histórico antes de repetir. A mesma solicitação não será reenviada se já estiver registrada.`);
    } finally { lock.current = false; setBusy(false); onBusyChange?.(false); }
  };
  return <div className="space-y-3 rounded-xl border border-slate-300 p-4 dark:border-slate-600">
    {!operation && <button type="button" className="fm-secondary disabled:opacity-50" onClick={check} disabled={busy}>{busy ? 'Conferindo...' : 'Conferir saldo e movimentação'}</button>}
    {validPreview && !operation && <>
      <p className="text-sm font-semibold">Depósito físico ID {preview.depositId} · {direction === 'E' ? 'Entrada' : 'Saída'}</p>
      <ul className="space-y-2 text-sm">{preview.items.map((item) => {
        const estimated = direction ? estimatedStockBalance(item.physical, item.quantity, direction) : null;
        return <li key={item.productId} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <p className="font-semibold">{item.name}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">ID do produto: {item.productId}</p>
          <dl className="mt-2 grid grid-cols-3 gap-2">
            <div><dt className="text-xs text-slate-500 dark:text-slate-400">Saldo atual</dt><dd className="font-semibold">{formatQuantity(item.physical)}</dd></div>
            <div><dt className="text-xs text-slate-500 dark:text-slate-400">{direction === 'E' ? 'Entrada' : 'Saída'}</dt><dd className={`font-semibold ${direction === 'E' ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}`}>{direction === 'E' ? '+' : '−'}{formatQuantity(item.quantity)}</dd></div>
            <div><dt className="text-xs text-slate-500 dark:text-slate-400">Saldo estimado</dt><dd className="font-semibold">{estimated === null ? 'Indisponível' : formatQuantity(estimated)}</dd></div>
          </dl>
        </li>;
      })}</ul>
      <p className="text-xs text-slate-500 dark:text-slate-400">O saldo final é uma estimativa e pode mudar; o Bling será consultado novamente ao confirmar.</p>
      {previewIssue && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{previewIssue}</p>}
      {preview.warnings.map((warning) => <p key={warning} className="text-sm text-amber-700 dark:text-amber-300">{warning}</p>)}
      {preview.warnings.length > 0 && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={allowNegative} onChange={(event) => setAllowNegative(event.target.checked)} disabled={busy} />{input.direction === 'E' ? 'Continuar mesmo sem saldo informado.' : 'Continuar mesmo sem estoque suficiente ou sem saldo informado.'}</label>}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={busy} />Conferi produtos, quantidades e depósito. Este movimento ainda não foi lançado no Bling.</label>
      <button type="button" className="fm-primary disabled:opacity-50" disabled={busy || Boolean(previewIssue) || !confirmed || preview.warnings.length > 0 && !allowNegative} onClick={submit}>{busy ? 'Registrando...' : input.source === 'approval' ? 'Aprovar pedido e dar baixa' : input.direction === 'E' ? 'Confirmar entrada no Bling' : 'Confirmar saída no Bling'}</button>
    </>}
    {operation && <p role={operation.status === 'completed' ? 'status' : 'alert'} className="text-sm">{operationMessage(operation)} Referência: {operation.id}</p>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </div>;
}
