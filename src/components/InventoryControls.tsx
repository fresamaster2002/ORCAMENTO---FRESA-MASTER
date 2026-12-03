import { useEffect, useRef, useState } from 'react';
import { inventoryApi } from '../inventoryApi';
import type { InventoryStockProduct } from '../inventoryLevels';
import { InventoryDirectionPicker } from './InventoryDirectionPicker';
import { InventoryMovementReview } from './InventoryMovementReview';
import { InventoryProductPicker } from './InventoryProductPicker';

export type PhysicalDeposit = { id: string; name: string };
export type InventoryShortcut = { productId: string; direction: 'E' | 'S'; sequence: number };
export function InventoryControls({ products, shortcut, onChanged, onDepositChange, onMovementBusyChange }: { products: InventoryStockProduct[]; shortcut: InventoryShortcut | null; onChanged: () => void; onDepositChange: (deposit: PhysicalDeposit | null) => void; onMovementBusyChange: (busy: boolean) => void }) {
  const [deposits, setDeposits] = useState<{ id: string; name: string }[]>([]);
  const [depositId, setDepositId] = useState('');
  const [savedDeposit, setSavedDeposit] = useState('');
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
      const settings = await inventoryApi<{ depositId: string; deposits: { id: string; name: string }[] }>('settings');
      setDeposits(settings.deposits); setDepositId(settings.depositId); setSavedDeposit(settings.depositId);
      onDepositChange(settings.deposits.find((item) => item.id === settings.depositId) || null);
    } catch (cause) { onDepositChange(null); setError(cause instanceof Error ? cause.message : 'Falha ao carregar o controle de estoque.'); }
    finally { lock.current = false; setBusy(false); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!shortcut) return;
    setProductId(shortcut.productId); setDirection(shortcut.direction); setQuantity(''); setReason(''); setGeneration((value) => value + 1);
  }, [shortcut]);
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
  const lastPhysicalBalance = product?.balance?.deposits.find((entry) => entry.id === savedDeposit)?.physical;
  const parsedQuantity = /^\d+(?:[.,]\d+)?$/.test(quantity.trim()) ? Number(quantity.replace(',', '.')) : NaN;
  return <section id="inventory-movements" className="fm-panel scroll-mt-32 space-y-4 p-5 sm:p-6">
    <h2 className="text-lg font-bold">Entradas e saídas pelo app</h2>
    <p className="text-sm">Selecione o depósito físico da Fresa Master. As baixas dos pedidos aprovados e das remessas ao Full sairão apenas deste depósito; não será criada entrada no Full.</p>
    <fieldset disabled={movementBusy} className="space-y-4">
    {savedDeposit && <p role="status" className="text-sm">Depósito físico salvo: {deposits.find((deposit) => deposit.id === savedDeposit)?.name || savedDeposit}.</p>}
    <details className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
    <summary className="cursor-pointer text-sm font-semibold">Configurar depósito físico</summary>
    <div className="mt-3 flex flex-wrap items-end gap-3">
      <label className="text-sm">Depósito físico<select className="fm-input mt-1 block w-full" value={depositId} onChange={(event) => setDepositId(event.target.value)} disabled={busy}>
        <option value="">Selecione o depósito</option>{deposits.map((deposit) => <option key={deposit.id} value={deposit.id}>{deposit.name} · ID {deposit.id}</option>)}
      </select></label>
      <button type="button" className="fm-primary disabled:opacity-50" onClick={configure} disabled={busy || !depositId}>Salvar depósito físico</button>
      <button type="button" className="fm-secondary disabled:opacity-50" onClick={load} disabled={busy}>Atualizar configuração</button>
    </div></details>
    <p className="text-sm text-amber-700 dark:text-amber-300">Mantenha desativada no Bling a baixa automática por pedido/NF-e para os movimentos feitos pelo app. Voltar um pedido para rascunho não estorna estoque; registre a devolução manualmente.</p>
    <InventoryDirectionPicker label="1. O que você deseja fazer?" value={direction} onChange={setDirection} disabled={movementBusy} />
    <p className="text-sm text-slate-600 dark:text-slate-300">2. Selecione o produto, a quantidade e o motivo. Depois confira o saldo e confirme o lançamento.</p>
    <InventoryProductPicker key={shortcut?.sequence} products={products} productId={productId} onSelect={setProductId} />
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Quantidade<input className="fm-input mt-1 w-full" inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
      <label className="text-sm">Motivo / referência<input className="fm-input mt-1 w-full" maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Compra, devolução, avaria, ajuste..." /></label>
    </div>
    {product && <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm dark:border-slate-700 dark:bg-slate-800/40">
      <p className="font-semibold">{product.name}</p>
      <p className="text-xs text-slate-600 dark:text-slate-300">Código: {product.sku || 'não informado'} · ID {product.id}</p>
      <p className="mt-1">Último saldo consultado no depósito físico: <strong>{typeof lastPhysicalBalance === 'number' && Number.isFinite(lastPhysicalBalance) ? lastPhysicalBalance.toLocaleString('pt-BR', { maximumFractionDigits: 12 }) : 'Não informado'}</strong></p>
      <p className="text-xs text-slate-500 dark:text-slate-400">O saldo é consultado novamente na conferência.</p>
    </div>}
    {!products.length && <p className="text-sm">Use “Carregar produtos para movimentar” acima para selecionar os produtos.</p>}</fieldset>
    <InventoryMovementReview key={generation} input={{
      source: 'manual', direction, reason: reason.trim(), items: product && Number.isFinite(parsedQuantity) && parsedQuantity > 0 ? [{ productId: product.id, name: product.name, quantity: parsedQuantity }] : [],
    }} onBusyChange={(value) => { setMovementBusy(value); onMovementBusyChange(value); }} onComplete={async () => { onChanged(); await load(); }} />
    <button type="button" className="fm-secondary disabled:opacity-50" disabled={movementBusy} onClick={() => { setGeneration((value) => value + 1); setQuantity(''); setReason(''); }}>Novo lançamento manual</button>
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </section>;
}
