import { useEffect, useRef, useState } from 'react';
import { inventoryApi, operationMessage, type StockOperation } from '../inventoryApi';
import type { InventoryProduct } from '../inventoryReview';
import { InventoryMovementReview } from './InventoryMovementReview';

export type PhysicalDeposit = { id: string; name: string };
export function InventoryControls({ products, onChanged, onDepositChange }: { products: InventoryProduct[]; onChanged: () => void; onDepositChange: (deposit: PhysicalDeposit | null) => void }) {
  const [deposits, setDeposits] = useState<{ id: string; name: string }[]>([]);
  const [depositId, setDepositId] = useState('');
  const [savedDeposit, setSavedDeposit] = useState('');
  const [history, setHistory] = useState<StockOperation[]>([]);
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [direction, setDirection] = useState<'E' | 'S'>('E');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [movementBusy, setMovementBusy] = useState(false);
  const [generation, setGeneration] = useState(0);
  const lock = useRef(false);
  const load = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const [settings, result] = await Promise.all([
        inventoryApi<{ depositId: string; deposits: { id: string; name: string }[] }>('settings'),
        inventoryApi<{ operations: StockOperation[] }>('history'),
      ]);
      setDeposits(settings.deposits); setDepositId(settings.depositId); setSavedDeposit(settings.depositId); setHistory(result.operations);
      onDepositChange(settings.deposits.find((item) => item.id === settings.depositId) || null);
    } catch (cause) { onDepositChange(null); setError(cause instanceof Error ? cause.message : 'Falha ao carregar o controle de estoque.'); }
    finally { lock.current = false; setBusy(false); }
  };
  useEffect(() => { void load(); }, []);
  const configure = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await inventoryApi('configure', { depositId });
      setSavedDeposit(depositId); setGeneration((value) => value + 1);
      onDepositChange(deposits.find((item) => item.id === depositId) || null);
    } catch (cause) {
      onDepositChange(null); setSavedDeposit('');
      setError(`${cause instanceof Error ? cause.message : 'Não foi possível salvar o depósito.'} Atualize a configuração para conferir o depósito salvo.`);
    }
    finally { lock.current = false; setBusy(false); }
  };
  const product = products.find((entry) => entry.id === productId);
  const parsedQuantity = /^\d+(?:[.,]\d+)?$/.test(quantity.trim()) ? Number(quantity.replace(',', '.')) : NaN;
  return <section className="fm-panel space-y-4 p-5 sm:p-6">
    <h2 className="text-lg font-bold">Entradas e saídas pelo app</h2>
    <p className="text-sm">Selecione o depósito físico da Fresa Master. As baixas dos pedidos aprovados e das remessas ao Full sairão apenas deste depósito; não será criada entrada no Full.</p>
    <fieldset disabled={movementBusy} className="space-y-4"><div className="flex flex-wrap items-end gap-3">
      <label className="text-sm">Depósito físico<select className="fm-input mt-1 block w-full" value={depositId} onChange={(event) => setDepositId(event.target.value)} disabled={busy}>
        <option value="">Selecione o depósito</option>{deposits.map((deposit) => <option key={deposit.id} value={deposit.id}>{deposit.name} · ID {deposit.id}</option>)}
      </select></label>
      <button type="button" className="fm-primary disabled:opacity-50" onClick={configure} disabled={busy || !depositId}>Salvar depósito físico</button>
      <button type="button" className="fm-secondary disabled:opacity-50" onClick={load} disabled={busy}>Atualizar configuração e histórico</button>
    </div>
    {savedDeposit && <p role="status" className="text-sm">Depósito físico salvo: {deposits.find((deposit) => deposit.id === savedDeposit)?.name || savedDeposit}.</p>}
    <p className="text-sm text-amber-700 dark:text-amber-300">Mantenha desativada no Bling a baixa automática por pedido/NF-e para os movimentos feitos pelo app. Voltar um pedido para rascunho não estorna estoque; registre a devolução manualmente.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Movimentação<select className="fm-input mt-1 w-full" value={direction} onChange={(event) => setDirection(event.target.value as 'E' | 'S')}><option value="E">Entrada de fresas</option><option value="S">Saída de fresas</option></select></label>
      <label className="text-sm">Fresa / produto do Bling<select className="fm-input mt-1 w-full" value={productId} onChange={(event) => setProductId(event.target.value)}><option value="">Selecione o produto</option>{products.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · {entry.sku || entry.id}</option>)}</select></label>
      <label className="text-sm">Quantidade<input className="fm-input mt-1 w-full" inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
      <label className="text-sm">Motivo / referência<input className="fm-input mt-1 w-full" maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Compra, devolução, avaria, ajuste..." /></label>
    </div>
    {!products.length && <p className="text-sm">Consulte o estoque acima para selecionar os produtos.</p>}</fieldset>
    <InventoryMovementReview key={generation} input={{
      source: 'manual', direction, reason: reason.trim(), items: product && Number.isFinite(parsedQuantity) && parsedQuantity > 0 ? [{ productId: product.id, name: product.name, quantity: parsedQuantity }] : [],
    }} onBusyChange={setMovementBusy} onComplete={async () => { onChanged(); await load(); }} />
    <button type="button" className="fm-secondary disabled:opacity-50" disabled={movementBusy} onClick={() => { setGeneration((value) => value + 1); setQuantity(''); setReason(''); }}>Novo lançamento manual</button>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    <h3 className="font-semibold">Últimas 50 movimentações do app</h3>
    <p className="text-xs text-slate-500">Não inclui lançamentos feitos fora do app. Operações interrompidas não são repetidas automaticamente.</p>
    <ul className="space-y-2">{history.map((operation) => <li key={operation.id} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-700">
      <p className="font-semibold">{operation.direction === 'E' ? 'Entrada' : 'Saída'} · {operation.reason}</p>
      <p>{new Date(operation.createdAt).toLocaleString('pt-BR')} · Depósito {operation.depositId} · {operation.id}</p>
      <p>{operationMessage(operation)}</p>
      <ul>{operation.items.map((item) => <li key={item.productId}>{item.name} · {item.quantity} un. · {({ pending: 'não enviado', created: 'confirmado', rejected: 'recusado', unknown: 'sem confirmação — confira no Bling' })[item.status]}{item.movementId ? ` · Lançamento ${item.movementId}` : ''}{item.error ? ` · ${item.error}` : ''}</li>)}</ul>
    </li>)}</ul>
    {!history.length && !busy && <p className="text-sm">Nenhuma movimentação carregada.</p>}
  </section>;
}
