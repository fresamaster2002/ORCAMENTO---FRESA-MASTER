import { loadQuoteHistory } from './workspaceSession';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface BackupRow {
  id: string;
  quote: unknown;
  updated_at: string;
}

export interface BackupData {
  format: 'fresa-master-data';
  version: 1;
  ownerId: string;
  createdAt: string;
  rows: BackupRow[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const iterations = 310000;
const maxBytes = 25 * 1024 * 1024;
const base64 = (bytes: Uint8Array) => {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) text += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(text);
};
const bytesFromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const buffer = (bytes: Uint8Array): ArrayBuffer => Uint8Array.from(bytes).buffer;

async function keyFor(password: string, salt: Uint8Array): Promise<CryptoKey> {
  if (password.length < 12) throw new Error('Use uma senha de backup com pelo menos 12 caracteres.');
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: buffer(salt), iterations, hash: 'SHA-256' }, key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export function validateBackup(value: unknown, ownerId: string): BackupData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('O conteúdo do backup é inválido.');
  const backup = value as Partial<BackupData>;
  if (backup.format !== 'fresa-master-data' || backup.version !== 1 || backup.ownerId !== ownerId || typeof backup.createdAt !== 'string'
    || !Number.isFinite(Date.parse(backup.createdAt)) || !Array.isArray(backup.rows)) throw new Error('Backup inválido ou pertencente a outra conta.');
  const ids = new Set<string>();
  for (const row of backup.rows) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id || row.id.length > 300 || ids.has(row.id)
      || !row.quote || typeof row.quote !== 'object' || Array.isArray(row.quote)
      || typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))) throw new Error('O backup contém registros inválidos ou duplicados. Nenhum dado foi restaurado.');
    ids.add(row.id);
  }
  return backup as BackupData;
}

export async function encryptBackup(data: BackupData, password: string): Promise<string> {
  validateBackup(data, data.ownerId);
  const plain = encoder.encode(JSON.stringify(data));
  if (plain.length > maxBytes) throw new Error('O backup excede 25 MB. Use o backup do banco Supabase para este volume.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buffer(iv) }, await keyFor(password, salt), plain);
  return JSON.stringify({ format: 'fresa-master-encrypted', version: 1, kdf: 'PBKDF2-SHA256', iterations, cipher: 'AES-256-GCM', salt: base64(salt), iv: base64(iv), data: base64(new Uint8Array(encrypted)) });
}

export async function decryptBackup(input: string, password: string, ownerId: string): Promise<BackupData> {
  if (input.length > Math.ceil(maxBytes * 1.4) + 4096) throw new Error('Arquivo de backup excede o limite permitido.');
  let envelope: Record<string, unknown>;
  try { envelope = JSON.parse(input); } catch { throw new Error('Arquivo de backup inválido.'); }
  if (!envelope || envelope.format !== 'fresa-master-encrypted' || envelope.version !== 1 || envelope.kdf !== 'PBKDF2-SHA256'
    || envelope.iterations !== iterations || envelope.cipher !== 'AES-256-GCM' || typeof envelope.salt !== 'string'
    || typeof envelope.iv !== 'string' || typeof envelope.data !== 'string') throw new Error('Formato de backup criptografado não reconhecido.');
  let plain: ArrayBuffer;
  try {
    const salt = bytesFromBase64(envelope.salt);
    const iv = bytesFromBase64(envelope.iv);
    const data = bytesFromBase64(envelope.data);
    if (salt.length !== 16 || iv.length !== 12 || data.length < 16 || data.length > maxBytes + 16) throw new Error('Dados inválidos');
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buffer(iv) }, await keyFor(password, salt), buffer(data));
  } catch {
    throw new Error('Senha incorreta ou arquivo de backup corrompido.');
  }
  let value: unknown;
  try { value = JSON.parse(decoder.decode(plain)); } catch { throw new Error('Conteúdo do backup inválido.'); }
  return validateBackup(value, ownerId);
}

export function backupStore(database: SupabaseClient, ownerId: string) {
  if (!ownerId) throw new Error('Entre na conta para acessar o backup.');
  return {
    async read(): Promise<BackupRow[]> {
      return loadQuoteHistory(async (offset, size) => {
        const { data, error } = await database.from('quotes').select('id,quote,updated_at').eq('owner_id', ownerId)
          .order('id').range(offset, offset + size - 1).abortSignal(AbortSignal.timeout(15000));
        if (error) throw error;
        if (!Array.isArray(data)) throw new Error('O banco não retornou os registros para o backup.');
        return data as BackupRow[];
      });
    },
    async restore(rows: BackupRow[]): Promise<{ inserted: number; skipped: number }> {
      let inserted = 0;
      for (let offset = 0; offset < rows.length; offset += 100) {
        const batch = rows.slice(offset, offset + 100);
        const { data, error } = await database.from('quotes').upsert(batch.map((row) => ({ ...row, owner_id: ownerId })), { onConflict: 'owner_id,id', ignoreDuplicates: true }).select('id').abortSignal(AbortSignal.timeout(15000));
        if (error || !Array.isArray(data)) throw new Error(`Restauração interrompida após ${inserted} registros inseridos. Confira o banco e refaça a prévia; registros existentes não foram substituídos. ${error?.message || 'Resposta inválida do banco.'}`);
        inserted += data.length;
      }
      return { inserted, skipped: rows.length - inserted };
    },
  };
}
