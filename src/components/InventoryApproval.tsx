import { useRef, useState } from 'react';
import type { QuoteData } from '../types';
import { operationMessage } from '../inventoryApi';
import { quoteStockSignature } from '../../supabase/functions/_shared/inventoryTypes';
import { InventoryMovementReview } from './InventoryMovementReview';

export function InventoryApproval({ quote, onSave }: { quote: QuoteData; onSave: (quote: QuoteData) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const lock = useRef(false);
  const signature = quoteStockSignature(quote.items);
  const changed = Boolean(quote.inventory && quote.inventory.signature !== signature);
  const save = async (next: QuoteData) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await onSave(next); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao salvar o pedido.'); }
    finally { lock.current = false; setBusy(false); }
  };
  const begin = async () => {
    if (lock.current) return;
    lock.current = true;
    setOpen(true); setReady(false); setError(''); setBusy(true);
    try { await onSave(quote); setReady(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível salvar para conferir o estoque.'); }
    finally { lock.current = false; setBusy(false); }
  };
  return <div className="w-full space-y-3">
    <button type="button" className="fm-primary disabled:opacity-50" onClick={begin} disabled={busy}>{quote.status === 'approved' ? 'Pedido aprovado ✓ · Estoque' : 'Aprovar pedido'}</button>
    {quote.inventory && <p className="text-sm">{changed ? 'Os itens mudaram depois do controle de estoque. Confira a baixa original e registre somente a diferença manualmente.' : quote.inventory.status === 'completed' ? 'Baixa de estoque confirmada no Bling.' : 'Pedido com baixa de estoque pendente de conferência.'}</p>}
    {open && <div className="space-y-3 rounded-xl bg-white p-4 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
      <p className="text-sm">A aprovação registra a saída no depósito físico. Sem peças, você pode confirmar o aviso e continuar mesmo assim. Falhas de conexão não impedem aprovar: a baixa ficará pendente.</p>
      {ready && <InventoryMovementReview key={quote.id} input={{ source: 'approval', quoteId: quote.id, expectedSignature: signature }} onBusyChange={setBusy}
        beforeSubmit={() => onSave({ ...quote, status: 'approved', inventory: { status: 'pending', signature, message: 'Aguardando confirmação do Bling.' } })}
        onComplete={(operation) => onSave({
          ...quote, status: 'approved',
          inventory: { status: operation.status === 'completed' ? 'completed' : 'attention', signature, operationId: operation.id, message: operationMessage(operation) },
        })} />}
      <button type="button" className="fm-secondary disabled:opacity-50" disabled={busy} onClick={() => save({
        ...quote, status: 'approved', inventory: quote.inventory || { status: 'pending', signature, message: 'Aprovado sem confirmação de baixa. Confira o estoque antes de registrar.' },
      })}>Aprovar sem baixar agora (fica pendente)</button>
      {quote.status === 'approved' && <><p className="text-sm text-amber-700 dark:text-amber-300">Voltar para rascunho não devolve as peças ao estoque. Reaprovar o mesmo pedido não repete a baixa. Registre devoluções e diferenças manualmente.</p>
        <button type="button" className="fm-secondary disabled:opacity-50" disabled={busy} onClick={() => save({ ...quote, status: 'draft' })}>Voltar para rascunho sem estornar estoque</button></>}
      <button type="button" className="fm-secondary disabled:opacity-50" disabled={busy} onClick={() => setOpen(false)}>Fechar conferência</button>
    </div>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </div>;
}
