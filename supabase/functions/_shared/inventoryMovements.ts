import { BlingFiscalError, requestBling } from './blingFiscal.ts';
import { resolveBlingProducts } from './blingProducts.ts';
import { blingFetch } from './blingTransport.ts';
import { formatBlingError } from './blingErrors.ts';
import { quoteStockSignature, type StockItem, type StockOperation, type StockPreview } from './inventoryTypes.ts';
export type { StockItem, StockOperation, StockPreview } from './inventoryTypes.ts';

type Data = Record<string, unknown>;
const object = (value: unknown): Data => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const validId = (value: unknown) => /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));
export interface InventoryStore {
  settings(): Promise<string>;
  configure(depositId: string): Promise<void>;
  quote(id: string): Promise<Data>;
  get(id: string): Promise<StockOperation | null>;
  reserve(record: StockOperation): Promise<boolean>;
  save(record: StockOperation): Promise<void>;
  history(): Promise<StockOperation[]>;
}

export async function listInventoryDeposits(token: string) {
  if (!token) throw new BlingFiscalError('Conecte o Bling para consultar os depósitos.', 401);
  const deposits: { id: string; name: string }[] = [];
  for (let page = 1; page <= 100; page++) {
    const response = await requestBling(token, `/depositos?pagina=${page}&limite=100&situacao=1`);
    if (!Array.isArray(response.data)) throw new BlingFiscalError('O Bling não retornou os depósitos.', 502);
    for (const raw of response.data) {
      const entry = object(raw);
      if (!validId(entry.id) || !text(entry.descricao)) throw new BlingFiscalError('Depósito inválido retornado pelo Bling.', 502);
      deposits.push({ id: String(entry.id), name: text(entry.descricao) });
    }
    if (response.data.length < 100) return deposits;
  }
  throw new BlingFiscalError('Limite de consulta de depósitos atingido.', 502);
}

function stockItems(value: unknown): StockItem[] {
  if (!Array.isArray(value) || !value.length || value.length > 200) throw new BlingFiscalError('Inclua de 1 a 200 itens.');
  const items = new Map<string, StockItem>();
  for (const raw of value) {
    const item = object(raw);
    if (!validId(item.productId) || typeof item.quantity !== 'number' || !Number.isFinite(item.quantity) || item.quantity <= 0) throw new BlingFiscalError('Confira produto e quantidade positiva de todos os itens.');
    const productId = String(item.productId);
    const quantity = (items.get(productId)?.quantity || 0) + item.quantity;
    if (!Number.isFinite(quantity) || quantity > 1e9) throw new BlingFiscalError('Quantidade fora do limite permitido.');
    items.set(productId, { productId, name: text(item.name).slice(0, 500) || `Produto ${productId}`, quantity });
  }
  return [...items.values()].sort((a, b) => a.productId.localeCompare(b.productId));
}

type Prepared = { depositId: string; items: StockItem[]; direction: 'E' | 'S'; source: StockOperation['source']; quoteSignature?: string };
async function prepare(input: Data, token: string, store: InventoryStore): Promise<Prepared> {
  if (!token) throw new BlingFiscalError('Conecte o Bling antes de movimentar estoque.', 401);
  const source = input.source;
  if (!['manual', 'document', 'approval'].includes(String(source))) throw new BlingFiscalError('Origem da movimentação inválida.');
  const depositId = await store.settings();
  if (!validId(depositId)) throw new BlingFiscalError('Selecione e salve o depósito físico na aba Estoque.', 409);
  if (input.expectedDepositId !== undefined && input.expectedDepositId !== depositId) throw new BlingFiscalError('O depósito físico mudou. Confira a movimentação novamente.', 409);
  let items: StockItem[];
  let quoteSignature: string | undefined;
  if (source === 'approval') {
    const quoteId = text(input.quoteId);
    if (!quoteId || quoteId.length > 100) throw new BlingFiscalError('Orçamento inválido.');
    const quote = await store.quote(quoteId);
    quoteSignature = quoteStockSignature(quote.items);
    if (input.expectedSignature !== quoteSignature) throw new BlingFiscalError('Os itens do pedido mudaram. Salve e confira novamente antes de baixar.', 409);
    if (!Array.isArray(quote.items) || !quote.items.length) throw new BlingFiscalError('Inclua produtos no orçamento.');
    const fiscalItems = quote.items.map((raw) => {
      const item = object(raw);
      return { sku: text(item.sku), blingProductId: text(item.blingProductId), description: text(item.description), quantity: item.quantity as number, unitPrice: 0 };
    });
    const resolved = await resolveBlingProducts(token, fiscalItems);
    if (resolved.items.some((item) => !item.blingProductId)) throw new BlingFiscalError('Há ferramenta sem vínculo exato com o Bling. Selecione-a no catálogo; a aprovação pode continuar com baixa pendente.', 409);
    items = stockItems(resolved.items.map((item) => ({ productId: item.blingProductId, name: item.description, quantity: item.quantity })));
  } else items = stockItems(input.items);
  const direction = source === 'approval' ? 'S' : input.direction;
  if (direction !== 'E' && direction !== 'S') throw new BlingFiscalError('Selecione entrada ou saída.');
  return { depositId, items, direction, source: source as StockOperation['source'], ...(quoteSignature ? { quoteSignature } : {}) };
}

export async function previewInventoryMovement(input: Data, token: string, store: InventoryStore): Promise<StockPreview> {
  const prepared = await prepare(input, token, store);
  return previewPrepared(prepared, token);
}

async function previewPrepared(prepared: Prepared, token: string): Promise<StockPreview> {
  const balances = new Map<string, number | null>();
  for (let offset = 0; offset < prepared.items.length; offset += 100) {
    const params = new URLSearchParams();
    prepared.items.slice(offset, offset + 100).forEach((item) => params.append('idsProdutos[]', item.productId));
    const response = await requestBling(token, `/estoques/saldos?${params}`);
    if (!Array.isArray(response.data)) throw new BlingFiscalError('Não foi possível confirmar os saldos do depósito físico.', 502);
    for (const raw of response.data) {
      const row = object(raw);
      const productId = String(object(row.produto).id);
      if (!prepared.items.some((item) => item.productId === productId) || balances.has(productId)) throw new BlingFiscalError('Saldos inconsistentes recebidos do Bling.', 502);
      const deposit = Array.isArray(row.depositos) ? row.depositos.map(object).find((entry) => String(entry.id) === prepared.depositId) : undefined;
      const physical = deposit?.saldoFisico;
      balances.set(productId, typeof physical === 'number' && Number.isFinite(physical) ? physical : null);
    }
  }
  const items = prepared.items.map((item) => ({ ...item, physical: balances.get(item.productId) ?? null }));
  const warnings = items.flatMap((item) => item.physical === null
    ? [`${item.name}: saldo físico não informado. Confira antes de continuar.`]
    : prepared.direction === 'S' && item.physical < item.quantity
      ? [`Não temos peças suficientes de ${item.name} no estoque: saldo ${item.physical}, saída ${item.quantity}. Continuar mesmo assim poderá deixar saldo negativo.`] : []);
  return { depositId: prepared.depositId, items, warnings };
}

export async function executeInventoryMovement(input: Data, token: string, store: InventoryStore) {
  let operationId = input.source === 'approval' ? `quote:${text(input.quoteId)}` : text(input.operationId);
  if (input.source === 'document') {
    const reference = text(input.documentReference).replace(/\s+/g, ' ').toUpperCase();
    if (!reference || reference.length > 200) throw new BlingFiscalError('Informe uma referência única para o documento (chave da NF ou identificação da remessa).');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(reference));
    operationId = `document:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  }
  if (!/^[\w:.-]{1,160}$/.test(operationId)) throw new BlingFiscalError('Identificação da operação inválida.');
  const previous = await store.get(operationId);
  if (previous) {
    if (input.source === 'approval' && previous.quoteSignature !== quoteStockSignature((await store.quote(text(input.quoteId))).items)) throw new BlingFiscalError('Este pedido já tem uma baixa registrada para outros itens ou quantidades. Não será baixado novamente. Confira o histórico e registre somente o ajuste manual necessário.', 409);
    checkDocumentRepeat(input, previous);
    return { operation: previous, reused: true };
  }
  if (input.confirm !== true) throw new BlingFiscalError('Confira os itens e confirme a movimentação.');
  const prepared = await prepare(input, token, store);
  const preview = await previewPrepared(prepared, token);
  if (input.expectedPhysical !== undefined) {
    if (prepared.source !== 'manual' || preview.items.length !== 1 || typeof input.expectedPhysical !== 'number' || !Number.isFinite(input.expectedPhysical)) {
      throw new BlingFiscalError('Saldo esperado inválido para a contagem física.');
    }
    if (preview.items[0].physical !== input.expectedPhysical) throw new BlingFiscalError('O saldo físico mudou. Confira a contagem novamente antes de ajustar.', 409);
  }
  if (preview.warnings.length && input.allowNegative !== true) throw new BlingFiscalError(preview.warnings.join('\n'), 409);
  const reason = prepared.source === 'approval' ? `Pedido aprovado ${text(input.quoteId)}` : text(input.reason);
  if (!reason || reason.length > 500) throw new BlingFiscalError('Informe um motivo de até 500 caracteres.');
  if (prepared.source === 'approval') {
    const saved = await store.quote(text(input.quoteId));
    if (saved.status !== 'approved' || quoteStockSignature(saved.items) !== prepared.quoteSignature) throw new BlingFiscalError('Salve a aprovação e confira os itens antes de registrar a baixa.', 409);
  }
  const operation: StockOperation = {
    id: operationId, ...prepared, reason, createdAt: new Date().toISOString(),
    fingerprint: JSON.stringify({ depositId: prepared.depositId, direction: prepared.direction, items: prepared.items }),
    status: 'processing', items: prepared.items.map((item) => ({ ...item, status: 'pending' })),
  };
  if (!await store.reserve(operation)) {
    const reserved = await store.get(operationId);
    if (!reserved) throw new BlingFiscalError('Outra solicitação está sendo processada. Consulte o histórico.', 409);
    checkDocumentRepeat(input, reserved);
    return { operation: reserved, reused: true };
  }
  for (const item of operation.items) {
    // Persist the uncertain state before every non-idempotent provider write.
    item.status = 'unknown';
    await store.save(operation);
    try {
      const response = await blingFetch(token, '/estoques', 'POST', {
        produto: { id: Number(item.productId) }, deposito: { id: Number(operation.depositId) },
        operacao: operation.direction, quantidade: item.quantity,
        observacoes: `Fresa Master [${operation.id}] ${reason}`,
      });
      const data: unknown = await response.json();
      if (!response.ok) {
        item.status = [400, 401, 403, 404, 422, 429].includes(response.status) ? 'rejected' : 'unknown';
        item.error = formatBlingError(data, `Bling respondeu HTTP ${response.status}.`);
      } else {
        const movementId = object(object(data).data).id;
        if (!validId(movementId)) throw new Error('Bling respondeu sem o ID do lançamento.');
        item.movementId = String(movementId);
        item.status = 'created';
      }
    } catch (error) {
      item.status = 'unknown';
      item.error = error instanceof Error ? error.message : 'Comunicação interrompida.';
      console.error('Não foi possível confirmar lançamento de estoque:', operation.id, item.productId, error);
    }
    operation.status = item.status === 'unknown' ? 'unknown' : item.status === 'rejected' ? 'partial' : 'processing';
    await store.save(operation);
    if (item.status !== 'created') return { operation, reused: false };
  }
  operation.status = 'completed';
  await store.save(operation);
  return { operation, reused: false };
}

function checkDocumentRepeat(input: Data, previous: StockOperation) {
  if (input.source !== 'document') return;
  const items = stockItems(input.items);
  const original = stockItems(previous.items);
  if (previous.source !== 'document' || previous.direction !== input.direction ||
      (input.expectedDepositId !== undefined && previous.depositId !== input.expectedDepositId) ||
      JSON.stringify(items.map(({ productId, quantity }) => ({ productId, quantity }))) !== JSON.stringify(original.map(({ productId, quantity }) => ({ productId, quantity })))) {
    throw new BlingFiscalError('Esta referência já possui movimentação com outro tipo, depósito, produtos ou quantidades. Confira o histórico antes de qualquer ajuste.', 409);
  }
}

export function createInventoryStore(base: string, apiKey: string, authorization: string): InventoryStore {
  const headers = { apikey: apiKey, Authorization: authorization, 'Content-Type': 'application/json' };
  const request = async (path: string, init: RequestInit = {}) => {
    if (!base || !apiKey || !authorization) throw new BlingFiscalError('Entre na conta e configure o Supabase para manter o histórico de estoque.', 503);
    const response = await fetch(`${base.replace(/\/+$/, '')}/rest/v1/${path}`, { ...init, headers: { ...headers, ...init.headers }, signal: AbortSignal.timeout(15000) });
    return response;
  };
  const rows = async (path: string): Promise<Data[]> => {
    const response = await request(path);
    if (!response.ok) throw new BlingFiscalError('Não foi possível ler o controle de estoque. Confira a conexão e a migração inventory no Supabase.', 503);
    const result: unknown = await response.json();
    if (!Array.isArray(result)) throw new BlingFiscalError('Resposta inválida do armazenamento de estoque.', 502);
    return result.map(object);
  };
  return {
    async settings() { return text((await rows('inventory_settings?select=deposit_id&limit=1'))[0]?.deposit_id); },
    async configure(depositId) {
      const response = await request('inventory_settings?on_conflict=owner_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ deposit_id: depositId }) });
      if (!response.ok) throw new BlingFiscalError('Não foi possível salvar o depósito físico.', 503);
    },
    async quote(id) {
      const result = await rows(`quotes?${new URLSearchParams({ id: `eq.${id}`, select: 'quote', limit: '1' })}`);
      if (!result.length) throw new BlingFiscalError('Salve o orçamento na nuvem antes de consultar ou baixar estoque.', 409);
      return object(result[0].quote);
    },
    async get(id) {
      const result = await rows(`inventory_operations?${new URLSearchParams({ id: `eq.${id}`, select: 'record', limit: '1' })}`);
      return result.length ? result[0].record as StockOperation : null;
    },
    async reserve(record) {
      const response = await request('inventory_operations', { method: 'POST', body: JSON.stringify({ id: record.id, record }) });
      if (response.status === 409) return false;
      if (!response.ok) throw new BlingFiscalError('Não foi possível reservar o lançamento. Nenhuma movimentação foi enviada.', 503);
      return true;
    },
    async save(record) {
      const response = await request(`inventory_operations?${new URLSearchParams({ id: `eq.${record.id}` })}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ record, updated_at: new Date().toISOString() }) });
      const saved: unknown = response.ok ? await response.json() : null;
      if (!Array.isArray(saved) || saved.length !== 1) throw new BlingFiscalError(`Falha ao salvar o lançamento ${record.id}. Não repita: consulte o histórico e o Bling antes de qualquer ajuste.`, 503);
    },
    async history() { return (await rows('inventory_operations?select=record&order=updated_at.desc&limit=50')).map((row) => row.record as StockOperation); },
  };
}

export async function handleInventoryAction(action: string, input: Data, token: string, store: InventoryStore) {
  if (action === 'settings') return { depositId: await store.settings(), deposits: await listInventoryDeposits(token) };
  if (action === 'configure') {
    const deposits = await listInventoryDeposits(token);
    const depositId = text(input.depositId);
    if (!deposits.some((deposit) => deposit.id === depositId)) throw new BlingFiscalError('Selecione um depósito ativo do Bling.');
    await store.configure(depositId);
    return { depositId };
  }
  if (action === 'preview') return { preview: await previewInventoryMovement(input, token, store) };
  if (action === 'movements') return executeInventoryMovement(input, token, store);
  if (action === 'history') return { operations: await store.history() };
  throw new BlingFiscalError('Ação de estoque não encontrada.', 404);
}
