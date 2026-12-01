import { useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { backupStore, decryptBackup, encryptBackup, type BackupData } from '../backup';
import { workspaceErrorMessage } from '../workspaceSession';

interface Props {
  database: SupabaseClient;
  ownerId: string;
  saveNow: () => Promise<void>;
}

export function BackupPanel({ database, ownerId, saveNow }: Props) {
  const store = useMemo(() => backupStore(database, ownerId), [database, ownerId]);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ backup: BackupData; missing: number; existing: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [restored, setRestored] = useState(false);
  const lock = useRef(false);
  const lastKey = `fresa_master_backup_download_${ownerId}`;
  const [last, setLast] = useState(() => localStorage.getItem(lastKey) || '');
  const run = async (operation: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    setError('');
    try { await operation(); } catch (failure) { setError(workspaceErrorMessage(failure)); }
    finally { lock.current = false; setBusy(false); }
  };
  const download = () => run(async () => {
    if (password !== confirmation) throw new Error('As senhas não coincidem.');
    await saveNow();
    const rows = await store.read();
    const createdAt = new Date().toISOString();
    const content = await encryptBackup({ format: 'fresa-master-data', version: 1, ownerId, createdAt, rows }, password);
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = `fresa-master-backup-${createdAt.slice(0, 10)}.fmbackup`;
      link.click();
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
    setMessage(`Download iniciado: ${rows.length} registros da conta. Confirme se o arquivo foi salvo em local seguro.`);
    try { localStorage.setItem(lastKey, createdAt); setLast(createdAt); }
    catch { setMessage(`Download iniciado: ${rows.length} registros. A data não pôde ser registrada neste navegador; confirme se o arquivo foi salvo em local seguro.`); }
    setPassword('');
    setConfirmation('');
  });
  const inspect = () => run(async () => {
    setPreview(null);
    if (!file) throw new Error('Selecione um arquivo de backup.');
    if (file.size > 36 * 1024 * 1024) throw new Error('Arquivo de backup excede o limite permitido.');
    const backup = await decryptBackup(await file.text(), password, ownerId);
    await saveNow();
    const current = new Set((await store.read()).map((row) => row.id));
    const missing = backup.rows.filter((row) => !current.has(row.id)).length;
    setPreview({ backup, missing, existing: backup.rows.length - missing });
    setPassword('');
  });
  const restore = () => run(async () => {
    if (!preview) throw new Error('Confira o arquivo antes de restaurar.');
    await saveNow();
    const result = await store.restore(preview.backup.rows);
    setPreview(null);
    setRestored(result.inserted > 0);
    setMessage(`${result.inserted} registros inseridos; ${result.skipped} já existiam e foram preservados. Recarregue o app para consultar os dados restaurados.`);
  });
  return <section aria-labelledby="backup-title" className="fm-panel space-y-4 p-5 sm:p-6">
    <h2 id="backup-title" className="text-lg font-bold">Backup dos dados</h2>
    <p className="text-sm text-slate-600 dark:text-slate-300">Baixe uma cópia criptografada dos registros salvos na conta: orçamentos, clientes dentro dos orçamentos, metas e controles de envio. Outras tabelas, usuários e credenciais das integrações não são incluídos. O conteúdo digitado nos registros é preservado.</p>
    <p className="text-xs text-slate-500 dark:text-slate-400">Não edite dados em outro dispositivo durante o backup. Guarde a senha e o arquivo em locais seguros: sem a senha não será possível recuperá-los. A data abaixo indica apenas que o download foi iniciado neste navegador, não prova que o arquivo foi guardado.</p>
    <p className="text-xs">Último download iniciado neste navegador: {last ? new Date(last).toLocaleString('pt-BR') : 'nenhum registrado'}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">Senha do backup<input type="password" autoComplete="new-password" value={password} onChange={(event) => { setPassword(event.target.value); setPreview(null); }} className="fm-input mt-1 w-full" /></label>
      <label className="text-sm">Confirmar senha para baixar<input type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} className="fm-input mt-1 w-full" /></label>
    </div>
    <button type="button" onClick={download} disabled={busy || restored} className="fm-primary disabled:opacity-50">Baixar backup criptografado</button>
    <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-700">
      <h3 className="font-bold">Restaurar registros ausentes</h3>
      <p className="text-xs text-slate-500 dark:text-slate-400">A prévia não altera dados. IDs já existentes nunca são substituídos; a verificação é repetida pelo banco na gravação. Antes de usar pedidos, notas ou envios restaurados, confira o estado atual no Bling e Melhor Envio.</p>
      <label className="block text-sm">Arquivo de backup<input type="file" accept=".fmbackup,application/json" onChange={(event) => { setFile(event.target.files?.[0] || null); setPreview(null); }} className="mt-1 block w-full text-sm" /></label>
      <button type="button" onClick={inspect} disabled={busy || restored} className="fm-secondary disabled:opacity-50">Desbloquear e conferir arquivo</button>
      {preview && <div className="space-y-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
        <p>Backup de {new Date(preview.backup.createdAt).toLocaleString('pt-BR')}: {preview.missing} registros ausentes e {preview.existing} já existentes. Nenhum registro existente será alterado.</p>
        <button type="button" onClick={restore} disabled={busy || preview.missing === 0} className="rounded-lg bg-indigo-600 px-3 py-2 font-semibold text-white disabled:opacity-50">Confirmar restauração dos ausentes</button>
        <button type="button" onClick={() => setPreview(null)} disabled={busy} className="ml-3 underline">Cancelar</button>
      </div>}
    </div>
    {message && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{message}</p>}
    {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
    {restored && <button type="button" className="fm-secondary" onClick={() => window.location.reload()}>Recarregar dados restaurados</button>}
  </section>;
}
