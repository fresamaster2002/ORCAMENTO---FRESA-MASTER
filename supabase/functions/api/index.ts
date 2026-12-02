import { completeDeliveryByCep, deliveryExtractionInstruction, deliveryExtractionSchema, normalizeExtractedDelivery } from '../_shared/deliveryExtraction.ts';
import { CnpjLookupError, lookupCnpj } from '../_shared/cnpjLookup.ts';
import { formatBlingError } from '../_shared/blingErrors.ts';
import { BlingFiscalError, blingFreight, buildSaleItems, buildSalePayment, handleBlingNfe, resolveSaleContact } from '../_shared/blingFiscal.ts';
import { listBlingSales } from '../_shared/blingSales.ts';
import { prepareBlingProduct } from '../_shared/blingProductCreate.ts';
import { resolveBlingProducts } from '../_shared/blingProducts.ts';
import { listBlingInventory } from '../_shared/blingInventory.ts';
import { createInventoryStore, handleInventoryAction } from '../_shared/inventoryMovements.ts';
import { extractInventoryInvoice } from '../_shared/inventoryInvoice.ts';
import { resolveToolNcm } from '../_shared/toolNcm.ts';
import { fetchBlingApi } from '../_shared/blingTransport.ts';
import { quoteMelhorEnvioShipment, SandboxShipmentError } from '../_shared/sandboxShipment.ts';
import { createProductionShipment, createShipmentQuoteStore, productionToken, ProductionShipmentError, testProductionConnection } from '../_shared/productionShipment.ts';
import { beginProductionOAuth, completeProductionOAuth, MelhorEnvioOAuthError, productionAccessToken, type MelhorEnvioTokenRecord, type MelhorEnvioTokenStore } from '../_shared/productionOAuth.ts';
import { verifyProductionShipmentInvoice } from '../_shared/productionInvoice.ts';
import { DEFAULT_ORIGIN_CEP, DEFAULT_PACKAGE_DIMENSIONS } from '../_shared/shippingDefaults.ts';
import { shippingPreflight } from '../_shared/shippingPreflight.ts';
import { blingReadinessIssues } from '../_shared/blingReadiness.ts';
import { listBlingNatures, selectedBlingNature } from '../_shared/blingNature.ts';
import { CadastralExtractionError, extractCadastralDocument } from '../_shared/cadastralExtraction.ts';

type EdgeRuntime = {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};
type JsonObject = Record<string, any>;

const edge = (globalThis as typeof globalThis & { Deno?: EdgeRuntime }).Deno;
const env = (name: string, fallback = '') => edge?.env.get(name) || fallback;
const allowedEmail = 'fresamaster0@gmail.com';
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-bling-token',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

type CatalogProduct = {
  id: string;
  sku: string;
  description: string;
  category: string;
  unitPrice: number;
  unit: string;
  ncm: string;
  weightGrams: number;
  tags: string[];
};

const normalizeText = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const ME_OAUTH_REDIRECT_URI = 'https://jnakhctoigbepxwbaygk.supabase.co/functions/v1/api/shipping/melhor-envio/callback';

function melhorEnvioTokenStore(): MelhorEnvioTokenStore {
  const base = env('SUPABASE_URL').replace(/\/+$/, '');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const configured = Boolean(base && key);
  return {
    async load(): Promise<MelhorEnvioTokenRecord | null> {
      if (!configured) return null;
      const response = await fetch(`${base}/rest/v1/melhor_envio_oauth?id=eq.1&select=access_token,refresh_token,expires_at,pending_state,pending_created_at&limit=1`, {
        headers, signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new MelhorEnvioOAuthError('Não foi possível ler a conexão OAuth salva no Supabase.', 503);
      const rows: unknown = await response.json();
      const row = Array.isArray(rows) && rows[0] && typeof rows[0] === 'object' ? rows[0] as Record<string, unknown> : null;
      if (!row) return null;
      return {
        accessToken: typeof row.access_token === 'string' ? row.access_token : '',
        refreshToken: typeof row.refresh_token === 'string' ? row.refresh_token : '',
        expiresAt: typeof row.expires_at === 'string' ? row.expires_at : '',
        ...(typeof row.pending_state === 'string' ? { pendingState: row.pending_state } : {}),
        ...(typeof row.pending_created_at === 'string' ? { pendingCreatedAt: row.pending_created_at } : {}),
      };
    },
    async save(record) {
      if (!configured) throw new MelhorEnvioOAuthError('Configure as credenciais de acesso ao Supabase na função api para armazenar tokens OAuth com segurança.', 503);
      const response = await fetch(`${base}/rest/v1/melhor_envio_oauth?on_conflict=id`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          id: 1,
          access_token: record.accessToken,
          refresh_token: record.refreshToken,
          expires_at: record.expiresAt,
          pending_state: record.pendingState || null,
          pending_created_at: record.pendingCreatedAt || null,
          updated_at: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new MelhorEnvioOAuthError('Não foi possível persistir a conexão OAuth no Supabase.', 503);
    },
  };
}

function melhorEnvioOAuthConfig() {
  return {
    clientId: env('MELHOR_ENVIO_CLIENT_ID'),
    clientSecret: env('MELHOR_ENVIO_CLIENT_SECRET'),
    redirectUri: ME_OAUTH_REDIRECT_URI,
    store: melhorEnvioTokenStore(),
  };
}

async function getProductionMelhorEnvioToken(): Promise<string> {
  return productionAccessToken(
    melhorEnvioOAuthConfig(),
    productionToken(env('MELHOR_ENVIO_PRODUCTION_TOKEN')),
  );
}

function normalizeBlingCatalogProducts(records: unknown[]): CatalogProduct[] {
  return records.flatMap((record, index) => {
    if (!record || typeof record !== 'object') return [];
    const product = record as JsonObject;
    const description = String(product.nome || product.descricao || product.descricaoCurta || '').trim();
    if (!description) return [];
    const sku = String(product.codigo || product.id || `BLING-${index + 1}`).trim();
    const category = String(product.categoriaProduto?.descricao || 'Produtos Bling');
    return [{
      id: String(product.id || sku), sku, description, category,
      unitPrice: Number(product.preco) || 0,
      unit: String(product.unidade || 'un'),
      ncm: resolveToolNcm(String(product.tributacao?.ncm || product.ncm || ''), description),
      weightGrams: (Number(product.pesoLiquido) || 0) * 1000,
      tags: [sku, category, product.descricaoCurta || '', description].join(' ').split(/[^\p{L}\p{N}]+/u).filter((tag: string) => tag.length > 1),
    }];
  });
}

function matchBlingCatalogProduct(query: string, catalog: CatalogProduct[]): CatalogProduct | null {
  if (!query) return null;
  const normalizedQuery = normalizeText(query);
  const queryTokens = [...new Set(normalizedQuery.split(' ').filter((token) => token.length > 1))];
  const exact = catalog.find((product) => {
    const sku = normalizeText(product.sku);
    return sku === normalizedQuery || (sku.length > 3 && normalizedQuery.includes(sku));
  });
  if (exact) return exact;
  const families = [['tct', 'widia'], ['3 cortes', 'tres cortes'], ['2 cortes', 'dois cortes'], ['1 corte', 'um corte'], ['helicoidal'], ['downcut', 'descendente'], ['vbit', 'v bit', 'v-bit'], ['pinca', 'er11', 'er16', 'er20', 'er25', 'er32']];
  const queryFamilies = families.filter((family) => family.some((term) => normalizedQuery.includes(normalizeText(term))));
  const queryDimensions = normalizedQuery.match(/\b\d+(?:\.\d+)?\b/g) || [];
  let best: CatalogProduct | null = null;
  let bestScore = 0;
  for (const product of catalog) {
    const searchable = normalizeText([product.description, product.category, product.sku, ...product.tags].join(' '));
    const productTokens = new Set(searchable.split(' '));
    const productNumbers = new Set(searchable.match(/\d+(?:\.\d+)?/g) || []);
    const productFamilies = families.filter((family) => family.some((term) => searchable.includes(normalizeText(term))));
    if (queryFamilies.length && !queryFamilies.every((family) => productFamilies.includes(family))) continue;
    let score = 0;
    for (const token of queryTokens) if (productTokens.has(token)) score += /^\d/.test(token) ? 5 : token.length > 3 ? 3 : 1;
    for (const dimension of queryDimensions) if (productNumbers.has(dimension)) score += 4;
    const angle = normalizedQuery.match(/\b(60|90)\b/);
    if (angle && searchable.includes(`${angle[1]} graus`)) score += 5;
    if (searchable.includes(normalizedQuery)) score += 8;
    if (score > bestScore) { best = product; bestScore = score; }
  }
  return bestScore >= 6 ? best : null;
}

function extractCepFromText(text: string): string {
  const labeled = text.match(/\bcep\b\s*(?:é|e|de|do|para|:|=|-)?\s*(\d{5}-?\d{3}|\d{8})/i);
  if (labeled) {
    const raw = labeled[1].replace(/\D/g, '');
    return raw.length === 8 ? `${raw.slice(0, 5)}-${raw.slice(5)}` : labeled[1];
  }
  const match = text.match(/(?:^|[^\d])(\d{5}-\d{3})(?!\d)/);
  if (match) return match[1];
  const plain8 = text.match(/(?:^|[^\d])(\d{8})(?!\d)/);
  if (plain8) return `${plain8[1].slice(0, 5)}-${plain8[1].slice(5)}`;
  return '';
}

function parseBrazilianNumber(value: string): number {
  const normalized = value.includes(',') || /\.\d{3}$/.test(value) ? value.replace(/\./g, '').replace(',', '.') : value;
  return Number(normalized);
}

const WORDS_TO_NUMBERS: Record<string, number> = {
  cem: 100, cento: 100, duzentos: 200, trezentos: 300, quatrocentos: 400, quinhentos: 500,
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
  dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19,
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, meia: 6, sete: 7, oito: 8, nove: 9,
};

function parseWordNumber(str: string): number | null {
  const words = str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+e\s+|\s+/);
  let total = 0;
  for (const w of words) {
    if (WORDS_TO_NUMBERS[w]) total += WORDS_TO_NUMBERS[w];
  }
  return total > 0 ? total : null;
}

function extractUnitPricesFromText(text: string): number[] {
  // Normaliza centavos falados: '145 e 50' ou '145 com 50' -> '145,50'
  const normalizedText = text
    .replace(/(\b\d{2,4})\s*reais?\s*(?:e|com)\s*(\d{1,2})(?:\s*centavos)?\b/gi, '$1,$2')
    .replace(/(\b\d{2,4})\s+(?:e|com)\s+(\d{1,2})\b(?!\s*(?:cortes|corte|dias|mm|graus))/gi, '$1,$2');

  // Isola a parte do produto antes do frete para que o valor do motoboy/sedex não seja capturado como preço unitário
  const toolText = normalizedText.replace(/\b(?:frete|envio|entrega|motoboy|moto boy|sedex|pac|jadlog|transportadora)\b(?:[^.;,\n]|,(?=\d))*/gi, ' ');

  const amount = '(?:\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
  const price = `(?:R\\$\\s*)?(${amount})`;
  const discountSpans = [...toolText.matchAll(new RegExp(
    `\\b(?:desconto|abatimento)\\b[^\\d\\n.;]{0,30}?(?:R\\$\\s*)?${amount}|(?:R\\$\\s*)?${amount}\\s*(?:reais?\\s*)?(?:de\\s+)?(?:desconto|abatimento)\\b`,
    'gi',
  ))].map((match) => [match.index || 0, (match.index || 0) + match[0].length]);

  const patterns = [
    // 1. Explícito 'cada': 'por 140 cada', 'a 140 cada', '140 reais cada', '140 cada uma', '140 cada peca'
    new RegExp(`${price}\\s*(?:reais?\\s*)?(?:cada(?:\\s+(?:fresa|unidade|uma|peça|peca|ferramenta))?|por\\s+(?:unidade|peça|peca)|a\\s+(?:unidade|peça|peca))`, 'gi'),
    new RegExp(`cada\\s+(?:fresa|unidade|uma|peça|peca)?\\s*(?:por|a|e|é|de|no valor de)?\\s*${price}`, 'gi'),

    // 2. Palavras de valor/unidade: 'no valor de 140', 'valor de 140', 'valor 140', 'preco 140', 'custando 140', 'sai por 140'
    new RegExp(`(?:no valor de|valor de|valor|preço de|preco de|preço|preco|custando|custa|sai por|sai a|unitário de|unitario de|unitário|unitario)\\s*:?\\s*${price}`, 'gi'),

    // 3. Preposição + preço: 'por 140 reais', 'a 140 reais', 'por 140', 'a 140'
    new RegExp(`(?:\\bpor|\\ba)\\s+${price}\\s*(?:reais)?(?:\\s|$|[,;.]|(?=\\s*(?:e\\s+frete|e\\s+envio)))`, 'gi'),

    // 4. Notação explícita R$
    new RegExp(`R\\$\\s*(${amount})`, 'gi'),
  ];

  const foundPrices: Array<{ index: number; value: number }> = [];
  for (const pattern of patterns) {
    for (const match of toolText.matchAll(pattern)) {
      const value = parseBrazilianNumber(match[1]);
      const matchStart = match.index || 0;
      if (discountSpans.some(([start, end]) => matchStart >= start && matchStart < end)) continue;
      if (Number.isFinite(value) && value >= 10 && value <= 10000) {
        if (!foundPrices.some((p) => p.value === value || Math.abs(p.index - matchStart) < 8)) {
          foundPrices.push({ index: matchStart, value });
        }
      }
    }
  }

  // Verifica números por extenso caso não tenha encontrado em dígitos: 'por cento e quarenta cada'
  if (foundPrices.length === 0) {
    const spelledMatch = toolText.match(/(?:por|a|valor de|preco de|custando)\s+([a-z\s]+?)\s*(?:reais)?\s*(?:cada|por unidade|$|[,;.])/i);
    if (spelledMatch) {
      const spelledVal = parseWordNumber(spelledMatch[1]);
      if (spelledVal && spelledVal >= 10) {
        foundPrices.push({ index: spelledMatch.index || 0, value: spelledVal });
      }
    }
  }

  // Último recurso: primeiro número com cara de preço fora de CEP, desconto, medidas e quantidades
  if (foundPrices.length === 0) {
    let rest = toolText;
    for (const [start, end] of [...discountSpans].sort((a, b) => b[0] - a[0])) rest = `${rest.slice(0, start)} ${rest.slice(end)}`;
    rest = rest.replace(/\bcep\b\s*[:\-]?\s*[\d.\-]+/gi, ' ').replace(/\d{5}-?\d{3}/g, ' ');
    for (const match of rest.matchAll(new RegExp(`(?<![\\d,.])(${amount})(?![\\d,.]*\\d)(?!\\s*(?:cortes?|corte|mm|graus|dias|x|fresas?|unidades?|pecas?|peças?|%))`, 'gi'))) {
      const value = parseBrazilianNumber(match[1]);
      if (Number.isFinite(value) && value >= 30 && value <= 10000) {
        foundPrices.push({ index: match.index || 0, value });
        break;
      }
    }
  }

  foundPrices.sort((a, b) => a.index - b.index);
  return foundPrices.map((p) => p.value);
}

function extractDiscountAmountFromText(text: string): number | null {
  if (/\b(?:sem desconto|sem abatimento|não (?:dei|apliquei|concedi|quero dar|vou dar) (?:nenhum )?(?:desconto|abatimento))\b/i.test(text)) return 0;
  const amount = '(\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
  const patterns = [
    new RegExp(`\\b(?:desconto|abatimento)\\b[^\\d\\n.;]{0,30}?(?:R\\$\\s*)?${amount}(?:\\s*reais?)?`, 'i'),
    new RegExp(`(?:R\\$\\s*)?${amount}\\s*(?:reais?\\s*)?(?:de\\s+)?(?:desconto|abatimento)\\b`, 'i'),
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const beforeMatch = text.slice(Math.max(0, (match.index || 0) - 40), match.index);
    if (/\b(?:sem|nenhum|nenhuma|não|nao)\s+(?:(?:quero|dar|dê|de|aplique|um|o)\s+)*$/i.test(beforeMatch)) continue;
    const value = parseBrazilianNumber(match[1]);
    if (Number.isFinite(value) && value > 0 && value <= 10000) return value;
  }
  return null;
}

function extractMotoboyPriceFromText(text: string): number | null {
  const amount = '(?:\\d{1,3}(?:\\.\\d{3})+(?:,\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
  const patterns = [
    new RegExp(`(?:motoboy|moto boy)[^.,;\\n]{0,35}?\\b(?:custou|custa|ficou em|ficou|deu|saiu por|saiu|cobrou|por|a|de|no valor de|valor de|:|-)\\s*(?:R\\$\\s*)?(${amount})(?:\\s*reais?)?`, 'i'),
    new RegExp(`\\b(?:motoboy|moto boy)\\s+(?:R\\$\\s*)?(${amount})(?:\\s*reais?)?`, 'i'),
    new RegExp(`(?:R\\$\\s*)?(${amount})\\s*(?:reais?\\s*)?(?:de|no|para o)?\\s*(?:frete\\s+)?(?:do\\s+)?(?:motoboy|moto boy)`, 'i'),
    new RegExp(`(?:frete|entrega|envio)\\s+(?:por\\s+|de\\s+|do\\s+)?(?:motoboy|moto boy)[^.,;\\n]{0,35}?(?:(?:custou|custa|ficou em|ficou|deu|saiu por|saiu|cobrou|por|a|de|no valor de|valor de|:|-)\\s*)?(?:R\\$\\s*)?(${amount})`, 'i'),
    new RegExp(`(?:frete|entrega|envio)\\s+(?:de\\s+)?(?:R\\$\\s*)?(${amount})\\s*(?:reais?)?[^.,;\\n]{0,25}\\b(?:motoboy|moto boy)\\b`, 'i'),
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      const value = parseBrazilianNumber(match[1]);
      if (Number.isFinite(value) && value >= 0) return value;
    }
  }
  return null;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function html(content: string, status = 200): Response {
  return new Response(content, {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function routePath(request: Request): string {
  const pathname = new URL(request.url).pathname;
  const functionPrefix = '/functions/v1/api';
  const prefixIndex = pathname.indexOf(functionPrefix);
  const route = prefixIndex >= 0 ? pathname.slice(prefixIndex + functionPrefix.length) : pathname;
  return route.replace(/^\/api(?=\/|$)/, '') || '/';
}

function isPublicRoute(path: string, method: string): boolean {
  return method === 'GET' && (
    path === '/health' ||
    path === '/bling/oauth/callback' ||
    path === '/shipping/melhor-envio/callback'
  );
}

async function authorize(request: Request, path: string): Promise<Response | null> {
  if (isPublicRoute(path, request.method)) return null;

  const projectUrl = env('SUPABASE_URL');
  const publishableKey = env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY');
  const accessToken = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!projectUrl || !publishableKey) return json({ error: 'Autenticação Supabase não está configurada nesta função.' }, 503);
  if (!accessToken) return json({ error: 'Faça login para acessar este recurso.' }, 401);

  try {
    const response = await fetch(`${projectUrl}/auth/v1/user`, {
      headers: { apikey: publishableKey, Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) return json({ error: 'Sessão expirada. Entre novamente para continuar.' }, 401);
    const user = await response.json();
    if (user.email_confirmed_at == null || user.email?.toLowerCase() !== allowedEmail) {
      return json({ error: 'Esta conta não tem autorização para acessar o Fresa Master.' }, 403);
    }
  } catch {
    return json({ error: 'Não foi possível validar a sessão Supabase.' }, 503);
  }
  return null;
}

async function readJson(request: Request): Promise<JsonObject> {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

async function callGemini(parts: JsonObject[], systemInstruction: string, responseSchema?: JsonObject, maxOutputTokens = 1200, modelOverride?: string): Promise<JsonObject | string | null> {
  const apiKey = env('GEMINI_API_KEY');
  if (!apiKey) return null;
  const model = modelOverride || env('GEMINI_MODEL', 'gemini-3.5-flash-lite');
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          maxOutputTokens,
          ...(responseSchema ? { responseMimeType: 'application/json', responseSchema } : {}),
        },
      }),
    });
    if (!response.ok) return null;
    const payload = await response.json();
    const text = payload.candidates?.[0]?.content?.parts?.map((part: JsonObject) => part.text || '').join('').trim();
    return text ? (responseSchema ? JSON.parse(text) : text) : null;
  } catch {
    return null;
  }
}

function calculatePackageWeight(items: Array<{ description?: string; quantity?: number }>) {
  let grams = 150;
  let totalPieces = 0;
  for (const item of items || []) {
    const quantity = Number(item.quantity) || 1;
    totalPieces += quantity;
    const description = (item.description || '').toLowerCase();
    const toolWeight = /tct|widia|3 cortes|corte reto/.test(description) ? 110
      : /pinça|pinca|er11|er16|er20|er25|er32/.test(description) ? 85
      : /v-bit|chanfro|desbaste|12mm|1\/2/.test(description) ? 85
      : /acrílico|alumínio|1 corte|2 cortes/.test(description) ? 45 : 45;
    grams += quantity * toolWeight;
  }
  const rawKg = grams / 1000;
  const weightKg = rawKg <= 0.5 ? 0.5 : Number((Math.ceil(rawKg * 10) / 10).toFixed(1));
  return {
    weightKg,
    totalPieces,
    description: weightKg <= 0.5 ? '0,5 kg (padrão até 0,5 kg)' : `${weightKg.toFixed(1).replace('.', ',')} kg (${totalPieces} ferramentas com embalagem protetora)`,
  };
}

function calculateShippingRates(
  destinationCep: string,
  originCep = DEFAULT_ORIGIN_CEP,
  weightKg = 0.5,
  dimensions: JsonObject = { ...DEFAULT_PACKAGE_DIMENSIONS },
  customShipping?: JsonObject,
  insuranceEnabled = false,
  declaredValue = 280,
) {
  const destination = destinationCep.replace(/\D/g, '');
  const origin = (originCep || DEFAULT_ORIGIN_CEP).replace(/\D/g, '');
  const destDigit = destination ? Number(destination[0]) : 1;
  const originDigit = origin ? Number(origin[0]) : 1;
  const sameState = destDigit === originDigit;
  const closeRegion = Math.abs(destDigit - originDigit) <= 1;
  const zoneFactor = sameState ? 0.95 : closeRegion ? 1.15 : 1.35;
  const extraWeight = Math.max(0, weightKg - 0.5);
  const cubicWeight = ((dimensions.height || DEFAULT_PACKAGE_DIMENSIONS.height) * (dimensions.width || DEFAULT_PACKAGE_DIMENSIONS.width) * (dimensions.length || DEFAULT_PACKAGE_DIMENSIONS.length)) / 6000;
  const effectiveExtra = Math.max(extraWeight, cubicWeight > 1 ? cubicWeight - 0.5 : 0);
  const insuranceCost = declaredValue > 0 ? Number(Math.max(3.5, declaredValue * 0.015).toFixed(2)) : 0;
  const sedexBase = Number((28.5 * zoneFactor + effectiveExtra * 5.8 * zoneFactor).toFixed(2));
  const pacBase = Number((18.9 * zoneFactor + effectiveExtra * 3.2 * zoneFactor).toFixed(2));
  const jadlogBase = Number((17.4 * zoneFactor + effectiveExtra * 2.9 * zoneFactor).toFixed(2));
  const withInsurance = (price: number) => insuranceEnabled ? Number((price + insuranceCost).toFixed(2)) : price;
  const pacDays = sameState ? 4 : closeRegion ? 6 : 8;
  const options: JsonObject[] = [
    { service: 'SEDEX', name: insuranceEnabled ? 'Sedex c/ Seguro' : 'Sedex (Melhor Envio)', carrier: 'Correios', price: withInsurance(sedexBase), deliveryDays: sameState ? 2 : closeRegion ? 3 : 4, selected: true, insuranceIncluded: insuranceEnabled, insuranceCost, withInsurancePrice: Number((sedexBase + insuranceCost).toFixed(2)), withoutInsurancePrice: sedexBase },
    { service: 'PAC', name: insuranceEnabled ? 'PAC c/ Seguro' : 'PAC (Melhor Envio)', carrier: 'Correios', price: withInsurance(pacBase), deliveryDays: pacDays, selected: false, insuranceIncluded: insuranceEnabled, insuranceCost, withInsurancePrice: Number((pacBase + insuranceCost).toFixed(2)), withoutInsurancePrice: pacBase },
    { service: 'JADLOG_PACKAGE', name: insuranceEnabled ? 'Jadlog .Package c/ Seguro' : 'Jadlog .Package', carrier: 'Jadlog', price: withInsurance(jadlogBase), deliveryDays: Math.max(2, pacDays - 1), selected: false, insuranceIncluded: insuranceEnabled, insuranceCost, withInsurancePrice: Number((jadlogBase + insuranceCost).toFixed(2)), withoutInsurancePrice: jadlogBase },
    { service: 'RETIRADA', name: 'Retirada na Fresa Master', carrier: 'Balcão (Salto/SP)', price: 0, deliveryDays: 0, selected: false, insuranceIncluded: false, insuranceCost: 0, withInsurancePrice: 0, withoutInsurancePrice: 0 },
    { service: 'MOTOBOY', name: 'Envio por Motoboy / Aplicativo (Lalamove, Uber Flash)', carrier: 'Motoboy / App', price: 0, deliveryDays: 1, selected: false, insuranceIncluded: false, insuranceCost: 0, withInsurancePrice: 0, withoutInsurancePrice: 0 },
    { service: 'CONTA_FRESA', name: 'Envio por Nossa Conta (Cortesia Fresa Master)', carrier: 'Fresa Master', price: 0, deliveryDays: 2, selected: false, insuranceIncluded: false, insuranceCost: 0, withInsurancePrice: 0, withoutInsurancePrice: 0 },
  ];
  if (customShipping && Number(customShipping.amount) >= 0) {
    const base = Number(Number(customShipping.amount).toFixed(2));
    const insurance = insuranceEnabled && base > 0 ? insuranceCost : 0;
    options.unshift({ service: 'PROPRIO', name: customShipping.name || 'Frete Fresa Master (Transportadora Própria)', carrier: 'Fresa Master', price: Number((base + insurance).toFixed(2)), deliveryDays: 2, selected: false, insuranceIncluded: insurance > 0, insuranceCost: insurance, withInsurancePrice: Number((base + insuranceCost).toFixed(2)), withoutInsurancePrice: base });
  }
  return options;
}

function buildShipTo(quote: JsonObject) {
  const d = quote.shipping?.deliveryAddress;
  if (d?.enabled) {
    return { nome: d.recipient || quote.client?.name, endereco: d.address || '', numero: d.number || 'S/N', complemento: d.complement || '', bairro: d.neighborhood || '', cep: String(quote.shipping?.destinationCep || '').replace(/\D/g, ''), municipio: d.city || '', uf: d.state || 'SP' };
  }
  const c = quote.client || {};
  return { nome: c.name, endereco: c.address || '', numero: c.number || 'S/N', complemento: c.complement || '', bairro: c.neighborhood || '', cep: String(c.cep || '').replace(/\D/g, ''), municipio: c.city || '', uf: c.state || 'SP' };
}
async function lookupViaCep(cep: string): Promise<JsonObject | null> {
  const clean = (cep || '').replace(/\D/g, '');
  if (clean.length !== 8) return null;
  try {
    const response = await fetch(`https://viacep.com.br/ws/${clean}/json/`);
    const data = await response.json();
    if (!response.ok || data.erro) return null;
    return { logradouro: data.logradouro || '', bairro: data.bairro || '', cidade: data.localidade || '', uf: data.uf || '', ddd: data.ddd || '' };
  } catch {
    return null;
  }
}

async function liveShippingRates(destinationCep: string, originCep: string, weightKg: number, dimensions: JsonObject, insuranceEnabled: boolean, declaredValue: number): Promise<JsonObject[] | null> {
  const destination = (destinationCep || '').replace(/\D/g, '');
  if (destination.length !== 8) return null;
  let accessToken: string;
  try {
    accessToken = await getProductionMelhorEnvioToken();
  } catch (error) {
    if (!(error instanceof MelhorEnvioOAuthError)) throw error;
    console.warn('Cotação oficial indisponível; fretes serão identificados como estimativas:', error.message);
    return null;
  }
  if (!accessToken) return null;
  try {
    const response = await fetch('https://melhorenvio.com.br/api/v2/me/shipment/calculate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken.trim()}`, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'FresaMaster (fresamaster0@gmail.com)' },
      body: JSON.stringify({
        from: { postal_code: (originCep || DEFAULT_ORIGIN_CEP).replace(/\D/g, '') },
        to: { postal_code: destination },
        package: { height: Math.max(2, Number(dimensions.height) || DEFAULT_PACKAGE_DIMENSIONS.height), width: Math.max(11, Number(dimensions.width) || DEFAULT_PACKAGE_DIMENSIONS.width), length: Math.max(16, Number(dimensions.length) || DEFAULT_PACKAGE_DIMENSIONS.length), weight: Math.max(0.1, weightKg || 0.5) },
        options: { insurance_value: insuranceEnabled ? declaredValue : 0, receipt: false, own_hand: false },
        services: '1,2,3,4,17',
      }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (!Array.isArray(data)) return null;
    const insuranceFallback = Math.max(2.5, Number((declaredValue * 0.015).toFixed(2)));
    return data.flatMap((item: JsonObject) => {
      if (item.error) return [];
      const price = Number(item.custom_price || item.price || 0);
      if (!price) return [];
      const label = String(item.name || '').toLowerCase();
      const service = label.includes('sedex') ? 'SEDEX' : /\bpac\b/.test(label) ? 'PAC' : 'JADLOG_PACKAGE';
      const insurance = insuranceEnabled ? Number(Math.max(2.5, declaredValue * (service === 'SEDEX' ? 0.009 : 0.012)).toFixed(2)) : insuranceFallback;
      const base = insuranceEnabled ? Number(Math.max(0, price - insurance).toFixed(2)) : price;
      const insured = insuranceEnabled ? price : Number((price + insurance).toFixed(2));
      return [{ service, melhorEnvioServiceId: Number(item.id), melhorEnvioEnvironment: 'production', name: `${item.name} (Melhor Envio)`, carrier: item.company?.name || (label.includes('jadlog') ? 'Jadlog' : 'Correios'), price: insuranceEnabled ? insured : base, deliveryDays: Number(item.custom_delivery_time || item.delivery_time || 2), selected: false, insuranceIncluded: insuranceEnabled, insuranceCost: insurance, withInsurancePrice: insured, withoutInsurancePrice: base, isRealTimeMelhorEnvio: true }];
    });
  } catch {
    return null;
  }
}

function labelEstimatedCarrierRates(options: JsonObject[]): JsonObject[] {
  return options.map((option) => ['SEDEX', 'PAC', 'JADLOG_PACKAGE'].includes(String(option.service))
    ? { ...option, name: `Estimativa (sem cotação oficial) — ${option.name}` }
    : option);
}

function chooseRequestedCarrier(text: string, options: JsonObject[], price?: number | null): JsonObject {
  const normalized = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (normalized.includes('motoboy') || normalized.includes('moto boy')) {
    const value = price ?? 0;
    return { service: 'MOTOBOY', name: 'Envio por Motoboy', carrier: 'Motoboy / Aplicativo', price: value, deliveryDays: 1, selected: true, insuranceIncluded: false, insuranceCost: 0, withInsurancePrice: value, withoutInsurancePrice: value };
  }
  if (/(nossa conta|por conta|gratis|cortesia)/.test(normalized)) return options.find((item) => item.service === 'CONTA_FRESA') || options[0];
  if (normalized.includes('pac')) return options.find((item) => item.service === 'PAC') || options[0];
  if (normalized.includes('jadlog')) return options.find((item) => item.service === 'JADLOG_PACKAGE') || options[0];
  if (normalized.includes('retirada') || normalized.includes('balcao')) return options.find((item) => item.service === 'RETIRADA') || options[0];
  if (normalized.includes('proprio') || normalized.includes('transportadora')) return options.find((item) => item.service === 'PROPRIO') || options[0];
  return options.find((item) => item.service === 'SEDEX') || options[0];
}

function extractClientName(text: string, currentName = ''): string {
  const match = text.match(/(?:raz[aã]o social(?:\s+do cliente)?|nome do cliente|cliente)\s*(?:(?:é|eh|e|:|=|se chama|chama-se|chamado|chamada)\s*)?([^,;\n.]+)/i);
  let name = (match?.[1] || '')
    .replace(/\s+\b(?:cep|cnpj|cpf|telefone|e-?mail)\b.*$/i, '')
    .replace(/\s+\b(?:ser[aã]o?|vai|quer|pediu|solicitou|precisa|calcule|calcular)\b.*$/i, '')
    .replace(/^(?:é|eh|e|se chama|chama-se|chamado|chamada)\s+/i, '')
    .trim();
  if (name) {
    name = name.replace(/\b[a-z\u00C0-\u00FF]/g, (char) => char.toUpperCase());
  }
  return name || currentName || 'Cliente CNC Router';
}

function extractQuantityFromText(text: string): number {
  const normalized = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const numWords = Object.keys(WORDS_TO_NUMBERS).join('|');
  const qtyPattern = new RegExp(`\\b(\\d+|${numWords})\\s*(?:fresas?|brocas?|pinças?|pincas?|unidades?|peças?|pecas?|itens?|ferramentas?)\\b`, 'i');
  const match = normalized.match(qtyPattern);
  if (match) {
    const raw = match[1];
    const num = WORDS_TO_NUMBERS[raw] || Number.parseInt(raw, 10);
    if (Number.isFinite(num) && num > 0) return num;
  }

  const actionPattern = new RegExp(`(?:ser[aã]o|seria|manda|enviar?|quer|quero|preciso|adiciona|coloca|vai|tem)\\s+(\\d+|${numWords})\\b`, 'i');
  const matchAction = normalized.match(actionPattern);
  if (matchAction) {
    const raw = matchAction[1];
    const num = WORDS_TO_NUMBERS[raw] || Number.parseInt(raw, 10);
    if (Number.isFinite(num) && num > 0) return num;
  }

  return 1;
}

function extractProductDescription(text: string, previousDescription = ''): string {
  const numWords = Object.keys(WORDS_TO_NUMBERS).join('|');
  const priceKeywords = 'por|a|no valor de|valor de|valor|custando|custa|sai por|sai a|preço de|preco de|preço|preco|unitário de|unitario de|unitário|unitario';
  const spelledPriceNum = 'cento|cem|duzentos|trezentos|quatrocentos|quinhentos|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|dez';
  const stop = `(?=\\s+(?:${priceKeywords})\\s*(?:R\\$\\s*)?(?:[\\d.,]+|${spelledPriceNum})|\\s+\\b(?:frete|envio|entrega|calcule|calcular|cotar|cotação|sedex|pac|jadlog|motoboy|retirada|grátis|gratis)\\b|[,;\\n.]|$)`;
  const quantityMatch = text.match(new RegExp(`\\b(?:\\d+|${numWords})\\s*(?:fresas?|unidades?|itens?|peças?|pecas?)\\s*(?:(?:de|do tipo|tipo)\\s+)?(.+?)${stop}`, 'i'));
  const productMatch = text.match(new RegExp(`\\b(?:fresas?|brocas?|pinças?|pincas?|ferramentas?)\\s+(?:(?:de|do tipo|tipo)\\s+)?(.+?)${stop}`, 'i'));
  let description = (quantityMatch?.[1] || productMatch?.[1] || '')
    .replace(/^(?:de|do tipo|tipo)\s+/i, '')
    .replace(/^(?:da|do)\s+(?:fresa|pinça|pinca|ferramenta)\s+/i, '')
    .replace(/[\s,;:.]+$/, '')
    .trim();

  if (!description && previousDescription && !/\b(?:raz[aã]o social|nome do cliente|\bcep\b|melhor envio|calcule|frete|envio)\b/i.test(previousDescription)) {
    description = previousDescription.trim();
  }
  if (!description) return 'Fresa para Router CNC';
  if (/pinç|pinc/i.test(text) && !/pinç|pinc/i.test(description)) {
    description = `Pinça ${description}`;
  } else if (!/^(?:fresa|fresas|broca|brocas|pinça|pinca|ferramenta)/i.test(description)) {
    description = `Fresa ${description}`;
  }
  return description;
}

async function fallbackQuote(text: string, currentQuote: JsonObject = {}, catalog: CatalogProduct[] = []): Promise<JsonObject> {
  const cep = extractCepFromText(text);
  const quantity = extractQuantityFromText(text);
  const spokenPrices = extractUnitPricesFromText(text);
  const previousDescription = currentQuote.items?.[0]?.description || '';
  const parsedDescription = extractProductDescription(text, previousDescription);
  const matched = matchBlingCatalogProduct(parsedDescription, catalog);
  const unitPrice = spokenPrices[0] || matched?.unitPrice || 0;
  const item = {
    id: 'item-1', description: matched?.description || parsedDescription, category: matched?.category || 'Fresas Router CNC',
    sku: matched?.sku || '', blingProductId: matched && /^\d+$/.test(matched.id) ? matched.id : undefined, ncm: resolveToolNcm(matched?.ncm, matched?.description || parsedDescription), quantity, unit: 'un', unitPrice,
    totalPrice: quantity * unitPrice,
    notes: matched ? `Item cadastrado no Bling ERP (${matched.sku})` : 'Não localizado no catálogo real do Bling. Revise ou cadastre antes de faturar.',
  };
  const weight = calculatePackageWeight([item]);
  const shipping = currentQuote.shipping || {};
  const dimensions = shipping.packageDimensions || { ...DEFAULT_PACKAGE_DIMENSIONS };
  const customShipping = shipping.customShippingAmount === undefined ? undefined : { amount: shipping.customShippingAmount, name: shipping.customShippingName };
  const subtotal = quantity * unitPrice;
  const spokenDiscount = extractDiscountAmountFromText(text);
  const discountPercentage = 0;
  const discountAmount = Number(Math.min(
    subtotal,
    spokenDiscount ?? 0,
  ).toFixed(2));
  const insuranceEnabled = Boolean(shipping.insuranceEnabled);
  const liveOptions = await liveShippingRates(
    cep,
    shipping.originCep || DEFAULT_ORIGIN_CEP,
    weight.weightKg,
    dimensions,
    insuranceEnabled,
    subtotal,
  );
  const options = liveOptions?.length
    ? liveOptions
    : labelEstimatedCarrierRates(calculateShippingRates(cep || '00000000', shipping.originCep || DEFAULT_ORIGIN_CEP, weight.weightKg, dimensions, customShipping, insuranceEnabled, subtotal));
  for (const option of [
    { service: 'RETIRADA', name: 'Retirada na Fresa Master', carrier: 'Balcão (Salto/SP)', price: 0, deliveryDays: 0, selected: false, insuranceIncluded: false, insuranceCost: 0, withInsurancePrice: 0, withoutInsurancePrice: 0 },
    { service: 'MOTOBOY', name: 'Envio por Motoboy / Aplicativo', carrier: 'Motoboy / App', price: 0, deliveryDays: 1, selected: false, insuranceIncluded: false, insuranceCost: 0, withInsurancePrice: 0, withoutInsurancePrice: 0 },
    { service: 'CONTA_FRESA', name: 'Envio por Nossa Conta (Cortesia Fresa Master)', carrier: 'Fresa Master', price: 0, deliveryDays: 2, selected: false, insuranceIncluded: false, insuranceCost: 0, withInsurancePrice: 0, withoutInsurancePrice: 0 },
  ]) {
    if (!options.some((existing) => existing.service === option.service)) options.push(option);
  }
  const carrierPrice = extractMotoboyPriceFromText(text);
  const selected = chooseRequestedCarrier(text, options, carrierPrice);
  if (!options.some((option) => option.service === selected.service)) options.push(selected);
  else options[options.findIndex((option) => option.service === selected.service)] = selected;
  const selectedOptions = options.map((option) => ({ ...option, selected: option.service === selected.service }));
  const address = await lookupViaCep(cep);
  const previousClient = currentQuote.client || {};
  const clientName = extractClientName(text, previousClient.name || '');
  return {
    id: currentQuote.id || `FM-${Math.floor(100000 + Math.random() * 900000)}`, status: currentQuote.status || 'draft', createdAt: currentQuote.createdAt || new Date().toISOString(),
    client: { ...previousClient, name: clientName, tradeName: previousClient.tradeName || '', company: previousClient.company || clientName, email: previousClient.email || '', phone: previousClient.phone || '', document: previousClient.document || '', ie: previousClient.ie || '', cep: cep || previousClient.cep || '', address: address?.logradouro || previousClient.address || '', number: previousClient.number || '', neighborhood: address?.bairro || previousClient.neighborhood || '', city: address?.cidade || previousClient.city || '', state: address?.uf || previousClient.state || '' },
    project: { title: 'Fornecimento de Fresas Router CNC - Fresa Master', category: 'Ferramentas Router CNC', description: `Fornecimento de ${item.description} para usinagem CNC.`, deadline: `${selected.deliveryDays} dias úteis (${selected.name})`, validityDays: 10, date: new Date().toISOString().split('T')[0] },
    items: [item],
    shipping: { ...shipping, originCep: shipping.originCep || DEFAULT_ORIGIN_CEP, destinationCep: cep || previousClient.cep || '', weightKg: weight.weightKg, weightDescription: weight.description, packageDimensions: dimensions, customShippingAmount: customShipping?.amount, customShippingName: customShipping?.name, insuranceEnabled, selectedOption: selected, options: selectedOptions },
    financials: { subtotal, shippingAmount: Number(selected.price || 0), insuranceAmount: 0, discountPercentage, discountAmount, taxPercentage: 0, taxAmount: 0, totalAmount: Math.max(0, subtotal - discountAmount + Number(selected.price || 0)), paymentTerms: 'À vista via Pix ou Boleto', paymentMethod: 'Pix' },
    observations: ['Envio pelo Melhor Envio com seguro total.', 'Garantia contra defeitos de fabricação e balanceamento.'],
    notesForClient: 'Fresa Master - Sua router CNC trabalhando com máxima precisão.',
  };
}

async function extractQuote(body: JsonObject): Promise<Response> {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return json({ success: false, error: "O campo 'text' é obrigatório com a mensagem ou áudio transcrito do cliente." }, 400);
  if (text.length > 8000) return json({ success: false, error: 'O texto do pedido excede o limite de 8.000 caracteres.' }, 413);
  const catalog = normalizeBlingCatalogProducts(Array.isArray(body.blingProducts) ? body.blingProducts : []);
  const current = body.currentQuote || {};
  const schema = {
    type: 'OBJECT',
    properties: {
      summary: { type: 'STRING' }, confidence: { type: 'NUMBER' }, detectedCep: { type: 'STRING' }, detectedCarrier: { type: 'STRING' }, missingInfo: { type: 'ARRAY', items: { type: 'STRING' } }, observations: { type: 'ARRAY', items: { type: 'STRING' } },
      client: { type: 'OBJECT', properties: { name: { type: 'STRING' }, tradeName: { type: 'STRING' }, company: { type: 'STRING' }, email: { type: 'STRING' }, phone: { type: 'STRING' }, document: { type: 'STRING' }, ie: { type: 'STRING' }, cep: { type: 'STRING' }, address: { type: 'STRING' }, number: { type: 'STRING' }, neighborhood: { type: 'STRING' }, city: { type: 'STRING' }, state: { type: 'STRING' } }, required: ['name'] },
      items: { type: 'ARRAY', items: { type: 'OBJECT', properties: { description: { type: 'STRING' }, category: { type: 'STRING' }, sku: { type: 'STRING' }, ncm: { type: 'STRING' }, quantity: { type: 'NUMBER' }, unit: { type: 'STRING' }, unitPrice: { type: 'NUMBER' }, notes: { type: 'STRING' } }, required: ['description', 'quantity'] } },
      financials: { type: 'OBJECT', properties: { discountPercentage: { type: 'NUMBER' }, paymentTerms: { type: 'STRING' }, paymentMethod: { type: 'STRING' } }, required: [] },
    }, required: ['summary', 'client', 'items'],
  };
  const ai = await callGemini([{ text: `Extraia os dados deste orçamento da Fresa Master: ${text}\n\nIdentifique cliente, CEP, itens, quantidade, preços unitários ditados, frete e observações. Preserve valores e CEP explicitamente informados. O motoboy é frete, não produto. Não invente SKU, NCM ou preço. NCM padrão de fresas: 8207.70.10. Catálogo Bling disponível: ${JSON.stringify(catalog)}` }], 'Você é o assistente comercial da Fresa Master para ferramentas de router CNC. Retorne somente os dados solicitados em JSON.', schema);
  const parsed = ai && typeof ai === 'object' ? ai : null;
  const fallback = await fallbackQuote(text, current, catalog);
  if (!parsed) return json({ success: true, summary: 'Orçamento preenchido pelo analisador local Fresa Master.', confidence: 0.9, missingInfo: [], quote: fallback });

  const unitPrices = extractUnitPricesFromText(text);
  const items = (parsed.items || []).map((item: JsonObject, index: number) => {
    const match = matchBlingCatalogProduct(item.description || '', catalog) || ((parsed.items || []).length === 1 ? matchBlingCatalogProduct(text, catalog) : null);
    const quantity = Number(item.quantity) || 1;
    const spokenPrice = unitPrices.length === 1 ? unitPrices[0] : unitPrices[index];
    const unitPrice = spokenPrice || (match ? match.unitPrice : Number(item.unitPrice) || 0);
    return { id: `item-${index + 1}`, description: match?.description || item.description || 'Fresa para Router CNC', category: match?.category || item.category || 'Fresas Router CNC', sku: match?.sku || '', blingProductId: match && /^\d+$/.test(match.id) ? match.id : undefined, ncm: resolveToolNcm(match?.ncm, match?.description || item.description || 'Fresa para Router CNC'), quantity, unit: item.unit || 'un', unitPrice, totalPrice: quantity * unitPrice, notes: match ? `Item cadastrado no Bling ERP (${match.sku})` : 'Não localizado no catálogo real do Bling. Revise ou cadastre antes de faturar.' };
  });
  const cep = extractCepFromText(text) || parsed.detectedCep || parsed.client?.cep || current.client?.cep || '';
  const weight = calculatePackageWeight(items);
  const shippingState = current.shipping || {};
  const declaredValue = items.reduce((sum: number, item: JsonObject) => sum + item.totalPrice, 0);
  const localOptions = labelEstimatedCarrierRates(calculateShippingRates(cep || '00000000', shippingState.originCep || DEFAULT_ORIGIN_CEP, weight.weightKg, shippingState.packageDimensions, undefined, Boolean(shippingState.insuranceEnabled), declaredValue));
  const liveOptions = await liveShippingRates(cep, shippingState.originCep || DEFAULT_ORIGIN_CEP, weight.weightKg, shippingState.packageDimensions || { ...DEFAULT_PACKAGE_DIMENSIONS }, Boolean(shippingState.insuranceEnabled), declaredValue);
  const shippingOptions = liveOptions?.length
    ? [...liveOptions, ...localOptions.filter((option) => !['SEDEX', 'PAC', 'JADLOG_PACKAGE'].includes(String(option.service)))]
    : localOptions;
  const selected = chooseRequestedCarrier(`${text} ${parsed.detectedCarrier || ''}`, shippingOptions, extractMotoboyPriceFromText(text));
  if (!shippingOptions.some((option) => option.service === selected.service)) shippingOptions.push(selected);
  else shippingOptions[shippingOptions.findIndex((option) => option.service === selected.service)] = selected;
  const address = await lookupViaCep(cep);
  const client = { name: parsed.client?.name || 'Cliente Fresa Master', tradeName: parsed.client?.tradeName || '', company: parsed.client?.company || '', email: parsed.client?.email || '', phone: parsed.client?.phone || '', document: parsed.client?.document || '', ie: parsed.client?.ie || '', cep, address: parsed.client?.address || address?.logradouro || '', number: parsed.client?.number || '', neighborhood: parsed.client?.neighborhood || address?.bairro || '', city: parsed.client?.city || address?.cidade || '', state: parsed.client?.state || address?.uf || '' };
  const subtotal = items.reduce((sum: number, item: JsonObject) => sum + item.totalPrice, 0);
  const spokenDiscount = extractDiscountAmountFromText(text);
  const discountPercentage = 0;
  const discountAmount = Number(Math.min(
    subtotal,
    spokenDiscount ?? 0,
  ).toFixed(2));
  const quote = { ...fallback, client, items, shipping: { ...fallback.shipping, destinationCep: cep, weightKg: weight.weightKg, weightDescription: weight.description, packageDimensions: shippingState.packageDimensions || { ...DEFAULT_PACKAGE_DIMENSIONS }, selectedOption: selected, options: shippingOptions.map((option) => ({ ...option, selected: option === selected })) }, financials: { ...fallback.financials, subtotal, shippingAmount: Number(selected.price || 0), discountPercentage, discountAmount, totalAmount: Number(Math.max(0, subtotal - discountAmount + Number(selected.price || 0)).toFixed(2)), paymentTerms: parsed.financials?.paymentTerms || 'À vista via Pix ou Boleto', paymentMethod: parsed.financials?.paymentMethod || 'Pix' }, observations: parsed.observations || fallback.observations };
  return json({ success: true, summary: parsed.summary || 'Orçamento Fresa Master gerado com sucesso.', confidence: parsed.confidence || 0.95, missingInfo: parsed.missingInfo || [], quote });
}

async function extractDelivery(body: JsonObject): Promise<Response> {
  const text = body.text;
  if (typeof text !== 'string' || !text.trim()) return json({ error: 'Cole a mensagem com o endereço de entrega.' }, 400);
  if (text.length > 5000) return json({ error: 'O endereço excede o limite de 5.000 caracteres.' }, 413);
  try {
    const parsed = await callGemini([{ text }], deliveryExtractionInstruction, deliveryExtractionSchema);
    if (!parsed) {
      console.error('IA indisponível na extração do endereço de entrega.');
      return json({ error: 'Não foi possível consultar a IA. Tente novamente ou preencha o endereço manualmente.' }, 503);
    }
    const delivery = normalizeExtractedDelivery(parsed);
    return json({ success: true, ...await completeDeliveryByCep(delivery) });
  } catch (error) {
    console.error('Erro na extração do endereço de entrega:', error);
    return json({ error: error instanceof Error ? error.message : 'Não foi possível extrair o endereço de entrega.' }, 502);
  }
}

async function extractCadastral(body: JsonObject): Promise<Response> {
  try {
    return json(await extractCadastralDocument(body, { apiKey: env('GEMINI_API_KEY'), model: env('GEMINI_MODEL') }));
  } catch (error) {
    if (error instanceof CadastralExtractionError) return json({ success: false, error: error.message }, error.status);
    console.error('Falha na leitura cadastral:', error);
    return json({ success: false, error: 'Não foi possível ler o documento. Tente novamente com um PDF/foto legível.' }, 502);
  }
}

function generateBlingPayload(quote: JsonObject): JsonObject {
  const client = quote.client || {};
  const cleanDocument = String(client.document || '').replace(/\D/g, '');
  const cleanCep = String(client.cep || '').replace(/\D/g, '');
  const cleanPhone = String(client.phone || '').replace(/\D/g, '');
  const date = quote.project?.date || new Date().toISOString().split('T')[0];
  const items = quote.items || [];
  const blingJson = { numero: String(quote.id || '').replace(/\D/g, '') || String(Date.now()).slice(-6), numeroLoja: 'FRESA-MASTER', data: date, dataSaida: date, contato: { nome: client.name, tipoPessoa: cleanDocument.length === 14 ? 'J' : 'F', numeroDocumento: cleanDocument, ie: client.ie || '', email: client.email || '', telefone: cleanPhone, endereco: { endereco: client.address || '', numero: client.number || 'S/N', complemento: client.complement || '', bairro: client.neighborhood || '', cep: cleanCep, municipio: client.city || '', uf: client.state || 'SP' } }, itens: items.map((item: JsonObject, index: number) => ({ codigo: item.sku || `FM-${index + 1}`, descricao: item.description, unidade: item.unit || 'UN', quantidade: Number(item.quantity) || 1, valor: Number(item.unitPrice) || 0, ncm: item.ncm || '8207.70.10' })), transporte: { fretePorConta: 0, transportador: { nome: quote.shipping?.selectedOption?.carrier || 'Melhor Envio / Correios' }, frete: Number(quote.financials?.shippingAmount) || 0, etiqueta: buildShipTo(quote), volumes: [{ servico: quote.shipping?.selectedOption?.name || 'Sedex', pesoBruto: 0.35, pesoLiquido: 0.25 }] }, pagamento: { formaPagamento: { descricao: quote.financials?.paymentMethod || 'Pix' } }, observacoes: `Orçamento ${quote.id} gerado pela Fresa Master. ${(quote.observations || []).join(' ')}` };
  const cdata = (value: unknown) => String(value || '').replace(/\]\]>/g, ']]]]><![CDATA[>');
  const xmlItems = items.map((item: JsonObject, index: number) => `<item><codigo>${item.sku || `FM-${index + 1}`}</codigo><descricao><![CDATA[${cdata(item.description)}]]></descricao><un>${item.unit || 'UN'}</un><qtde>${Number(item.quantity) || 1}</qtde><vlr_unit>${Number(item.unitPrice || 0).toFixed(2)}</vlr_unit><tipo>P</tipo><origem>0</origem><class_fiscal>${item.ncm || '8207.70.10'}</class_fiscal></item>`).join('');
  const shipTo = buildShipTo(quote);
  const blingXml = `<?xml version="1.0" encoding="UTF-8"?><pedido><cliente><nome><![CDATA[${cdata(client.name)}]]></nome><tipoPessoa>${cleanDocument.length === 14 ? 'J' : 'F'}</tipoPessoa><cpf_cnpj>${cleanDocument}</cpf_cnpj><ie>${client.ie || ''}</ie><endereco><![CDATA[${cdata(client.address)}]]></endereco><numero>${client.number || 'S/N'}</numero><complemento><![CDATA[${cdata(client.complement)}]]></complemento><bairro><![CDATA[${cdata(client.neighborhood)}]]></bairro><cep>${cleanCep}</cep><cidade><![CDATA[${cdata(client.city)}]]></cidade><uf>${client.state || 'SP'}</uf><fone>${cleanPhone}</fone><email>${client.email || ''}</email></cliente><transporte><transportadora><![CDATA[${cdata(quote.shipping?.selectedOption?.carrier || 'Correios')}]]></transportadora><tipo_frete>R</tipo_frete><servico_correios>${quote.shipping?.selectedOption?.name || 'Sedex'}</servico_correios><dados_etiqueta><nome><![CDATA[${cdata(shipTo.nome)}]]></nome><endereco><![CDATA[${cdata(shipTo.endereco)}]]></endereco><numero>${shipTo.numero}</numero><complemento><![CDATA[${cdata(shipTo.complemento)}]]></complemento><bairro><![CDATA[${cdata(shipTo.bairro)}]]></bairro><cep>${shipTo.cep}</cep><municipio><![CDATA[${cdata(shipTo.municipio)}]]></municipio><uf>${shipTo.uf}</uf></dados_etiqueta></transporte><itens>${xmlItems}</itens><vlr_frete>${Number(quote.financials?.shippingAmount || 0).toFixed(2)}</vlr_frete><vlr_desconto>${Number(quote.financials?.discountAmount || 0).toFixed(2)}</vlr_desconto><obs><![CDATA[Orçamento Fresa Master ${quote.id}.]]></obs></pedido>`;
  return { blingJson, blingXml };
}

async function shippingCalculate(body: JsonObject): Promise<Response> {
  const destinationCep = String(body.destinationCep || '');
  if (!destinationCep) return json({ error: 'CEP de destino é obrigatório.' }, 400);
  const items = Array.isArray(body.items) ? body.items : [];
  let weight = Number(body.weightKg) > 0 ? Number(body.weightKg) : items.length ? calculatePackageWeight(items).weightKg : 0.5;
  const weightDescription = Number(body.weightKg) > 0 ? `${weight.toFixed(1).replace('.', ',')} kg (definido manualmente)` : calculatePackageWeight(items).description;
  let declaredValue = Number(body.declaredValue) || items.reduce((sum: number, item: JsonObject) => sum + (Number(item.totalPrice) || 0), 0) || 280;
  const dimensions = body.packageDimensions || { ...DEFAULT_PACKAGE_DIMENSIONS };
  const originCep = body.originCep || DEFAULT_ORIGIN_CEP;
  const insuranceEnabled = Boolean(body.insuranceEnabled);
  let options = await liveShippingRates(destinationCep, originCep, weight, dimensions, insuranceEnabled, declaredValue);
  const isLiveApi = Boolean(options?.length);
  if (!options?.length) options = labelEstimatedCarrierRates(calculateShippingRates(destinationCep, originCep, weight, dimensions, body.customShipping, insuranceEnabled, declaredValue));
  else {
    options.push(
      { service: 'RETIRADA', name: 'Retirada na Fresa Master', carrier: 'Balcão (Salto/SP)', price: 0, deliveryDays: 0, selected: false, insuranceIncluded: false, insuranceCost: 0, withInsurancePrice: 0, withoutInsurancePrice: 0 },
      { service: 'MOTOBOY', name: 'Envio por Motoboy / Aplicativo (Lalamove, Uber Flash)', carrier: 'Motoboy / App', price: 0, deliveryDays: 1, selected: false, insuranceIncluded: false, insuranceCost: 0, withInsurancePrice: 0, withoutInsurancePrice: 0 },
      { service: 'CONTA_FRESA', name: 'Envio por Nossa Conta (Cortesia Fresa Master)', carrier: 'Fresa Master', price: 0, deliveryDays: 2, selected: false, insuranceIncluded: false, insuranceCost: 0, withInsurancePrice: 0, withoutInsurancePrice: 0 },
    );
    if (body.customShipping && Number(body.customShipping.amount) >= 0) options.unshift({ service: 'PROPRIO', name: body.customShipping.name || 'Frete Fresa Master (Transportadora Própria)', carrier: 'Fresa Master', price: Number(Number(body.customShipping.amount).toFixed(2)), deliveryDays: 2, selected: false, insuranceIncluded: false, insuranceCost: 0, withInsurancePrice: Number(body.customShipping.amount), withoutInsurancePrice: Number(body.customShipping.amount) });
  }
  const address = await lookupViaCep(destinationCep);
  const insuranceAmount = insuranceEnabled ? Math.max(2.5, Number((declaredValue * 0.015).toFixed(2))) : 0;
  return json({ success: true, weightKg: weight, weightDescription, packageDimensions: dimensions, insuranceEnabled, declaredValue, insuranceAmount, isLiveApi, options, address });
}

const BLING_REDIRECT_URI = 'https://jnakhctoigbepxwbaygk.supabase.co/functions/v1/api/bling/oauth/callback';

async function blingDb(method: string, body?: unknown): Promise<any> {
  const base = env('SUPABASE_URL');
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!base || !key) return null;
  const headers: Record<string, string> = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  if (method === 'POST') headers.Prefer = 'resolution=merge-duplicates,return=minimal';
  const response = await fetch(`${base}/rest/v1/bling_tokens${method === 'GET' ? '?id=eq.1&select=*' : '?on_conflict=id'}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (!response.ok) { const detail = await response.text().catch(() => ''); console.error('bling_tokens', response.status, detail); if (method === 'POST') throw new Error('Não foi possível salvar o token do Bling (HTTP ' + response.status + '): ' + detail.slice(0, 200)); return null; }
  return method === 'GET' ? (await response.json().catch(() => []))[0] || null : true;
}

async function blingTokenRequest(params: URLSearchParams): Promise<JsonObject> {
  const credentials = btoa(`${env('BLING_CLIENT_ID')}:${env('BLING_CLIENT_SECRET')}`);
  const response = await fetch('https://api.bling.com.br/Api/v3/oauth/token', { method: 'POST', headers: { Authorization: `Basic ${credentials}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: params.toString() });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error(data.error?.description || data.error_description || data.error || `HTTP ${response.status}`);
  await blingDb('POST', { id: 1, access_token: data.access_token, refresh_token: data.refresh_token, expires_at: new Date(Date.now() + (Number(data.expires_in) || 21600) * 1000).toISOString(), updated_at: new Date().toISOString() });
  return data;
}

async function getBlingToken(): Promise<string> {
  const row = await blingDb('GET');
  if (row?.access_token) {
    if (new Date(row.expires_at).getTime() - Date.now() > 120000) return row.access_token;
    if (row.refresh_token && env('BLING_CLIENT_ID') && env('BLING_CLIENT_SECRET')) {
      try {
        const data = await blingTokenRequest(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: row.refresh_token }));
        return String(data.access_token);
      } catch { /* cai para o token estático */ }
    }
  }
  return env('BLING_API_TOKEN') || '';
}
async function testBling(token: string): Promise<JsonObject> {
  if (!token.trim()) return { success: false, connected: false, message: 'Nenhum token de API do Bling fornecido.' };
  const headers = { Authorization: `Bearer ${token.trim()}`, Accept: 'application/json' };
  const [contacts, products] = await Promise.all([
    fetchBlingApi('https://api.bling.com.br/Api/v3/contatos?limite=1', { headers }),
    fetchBlingApi('https://api.bling.com.br/Api/v3/produtos?pagina=1&limite=1', { headers }),
  ]);
  if (contacts.status === 401 || products.status === 401) return { success: false, connected: false, message: 'Token do Bling não autorizado ou expirado.' };
  if (!contacts.ok) return { success: false, connected: false, message: `Não foi possível validar a conta Bling (HTTP ${contacts.status}).` };
  const productData = products.ok ? await products.json().catch(() => ({})) : null;
  const count = Array.isArray(productData?.data) ? productData.data.length : 0;
  return { success: true, connected: true, productsReadable: products.ok, productCount: count, message: products.ok ? `Bling conectado. A permissão de produtos está ativa (${count} produto(s) nesta página).` : `Conta conectada, mas o Bling negou acesso a produtos (HTTP ${products.status}). Reative produtos:read.` };
}

async function route(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const path = routePath(request);
  const authError = await authorize(request, path);
  if (authError) return authError;
  const url = new URL(request.url);
  const body = request.method === 'POST' ? await readJson(request) : {};

  try {
    if (path === '/health' && request.method === 'GET') return json({ status: 'ok', company: 'Fresa Master', hasApiKey: Boolean(env('GEMINI_API_KEY')), model: env('GEMINI_MODEL', 'gemini-3.5-flash-lite'), timestamp: new Date().toISOString() });
    if (path === '/quote/extract' && request.method === 'POST') return await extractQuote(body);
    if (path === '/shipping/extract-delivery' && request.method === 'POST') return await extractDelivery(body);
    if (path === '/bling/lookup-cnpj' && request.method === 'POST') {
      try {
        return json({ success: true, ...await lookupCnpj(body.cnpj) });
      } catch (error) {
        if (error instanceof CnpjLookupError) return json({ success: false, error: error.message }, error.status);
        console.error('Erro na consulta cadastral por CNPJ:', error);
        return json({ success: false, error: 'Não foi possível consultar os dados deste CNPJ.' }, 502);
      }
    }
    if (path === '/bling/extract-cadastral' && request.method === 'POST') return await extractCadastral(body);
    if (path === '/bling/generate-payload' && request.method === 'POST') {
      if (!body.quote?.client) return json({ error: 'Orçamento inválido.' }, 400);
      try {
        const token = body.token || await getBlingToken();
        const resolved = await resolveBlingProducts(token, body.quote.items);
        const quote = { ...body.quote, items: resolved.items, financials: { ...body.quote.financials, shippingAmount: blingFreight(body.quote.financials), insuranceAmount: 0 } };
        const payment = await buildSalePayment(token, quote);
        const generated = generateBlingPayload(quote);
        delete generated.blingJson.pagamento;
        const nature = quote.client.operationNature ? await selectedBlingNature(token, quote.client) : undefined;
        generated.blingJson.itens = buildSaleItems(quote.items).map((item) => ({ ...item, ...(nature ? { naturezaOperacao: { id: Number(nature.id) } } : {}) }));
        Object.assign(generated.blingJson, payment);
        return json({ success: true, ...generated });
      } catch (error) {
        if (error instanceof BlingFiscalError) return json({ success: false, error: error.message, details: error.details }, error.status);
        throw error;
      }
    }
    if (path === '/quote/generate-proposal' && request.method === 'POST') {
      const quote = body.quote || {};
      const total = Number(quote.financials?.totalAmount || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      const shippingName = quote.shipping?.selectedOption?.name || 'Sedex (Melhor Envio)';
      const shippingCost = Number(quote.financials?.shippingAmount || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      const discountAmount = Number(quote.financials?.discountAmount || 0);
      const discountLine = discountAmount > 0
        ? `\n🏷️ *Desconto:* -${discountAmount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
        : '';
      const prompt = `Crie uma mensagem comercial da Fresa Master para ${body.channel === 'email' ? 'e-mail' : 'WhatsApp'} em tom ${body.tone || 'friendly'}. Cliente: ${quote.client?.name || ''}. CEP: ${quote.client?.cep || ''}. Itens: ${(quote.items || []).map((item: JsonObject) => `${item.description}: ${item.quantity} ${item.unit} x R$ ${Number(item.unitPrice).toFixed(2)} = R$ ${Number(item.totalPrice).toFixed(2)}`).join('; ')}. Subtotal R$ ${Number(quote.financials?.subtotal || 0).toFixed(2)}. Frete ${shippingName}: ${shippingCost}.${discountAmount > 0 ? ` Desconto concedido: R$ ${discountAmount.toFixed(2)}. Informe o desconto na mensagem.` : ' Não invente nem mencione desconto, pois nenhum foi aplicado.'} Prazo: ${quote.project?.deadline || 'A combinar'}. Total: ${total}. Pagamento: Pix (chave CNPJ 59.085.330/0001-70) ou link de pagamento com cartão de crédito (com juros). Peça confirmação do pedido. Não mencione nota fiscal, NF-e nem Bling.`;
      const ai = await callGemini([{ text: prompt }], 'Você é o assistente comercial da Fresa Master.', undefined, 700);
      const messageText = typeof ai === 'string' ? ai : '';
      const fallback = `Olá, *${quote.client?.name || 'cliente'}*! Tudo bem? Aqui é da *Fresa Master*.\n\nSegue o orçamento das ferramentas para sua router CNC:\n\n${(quote.items || []).map((item: JsonObject) => `🔹 *${item.description}*\n   ${item.quantity} un x R$ ${Number(item.unitPrice).toFixed(2)} = R$ ${Number(item.totalPrice).toFixed(2)}`).join('\n\n')}\n\n📦 *Frete:* ${shippingName} (${shippingCost})${discountLine}\n⏱️ *Prazo:* ${quote.project?.deadline || 'A combinar'}\n\n💰 *VALOR TOTAL:* ${total}\n💳 *Pagamento:* Pix (chave CNPJ 59.085.330/0001-70) ou link de pagamento com cartão de crédito (com juros)\n\nAssim que aprovar, é só nos avisar que já preparamos seu pedido!`;
      return json({ success: true, messageText: messageText || fallback });
    }
    if (path === '/shipping/calculate' && request.method === 'POST') return await shippingCalculate(body);
    if (['/shipping/check-cep', '/shipping/quote-production', '/shipping/create-production-shipment', '/shipping/production-shipment', '/shipping/test-production'].includes(path) && request.method === 'POST') {
      try {
        const token = typeof body.productionToken === 'string' && body.productionToken.trim()
          ? body.productionToken.trim()
          : await getProductionMelhorEnvioToken();
        if (path === '/shipping/test-production') return json(await testProductionConnection(token));
        if (path === '/shipping/check-cep') return json(await shippingPreflight(body, token));
        if (path === '/shipping/quote-production') return json(await quoteMelhorEnvioShipment(body, token, 'production'));
        const store = createShipmentQuoteStore(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY'), request.headers.get('authorization') || '');
        if (path === '/shipping/production-shipment') {
          if (typeof body.quoteId !== 'string' || !body.quoteId || body.quoteId.length > 100) return json({ success: false, error: 'Orçamento inválido.' }, 400);
          const saved = await store.load(body.quoteId);
          return json({ success: true, environment: 'production', shipment: saved.quote.productionShipment || null });
        }
        return json(await createProductionShipment(body, token, store, async (quote) => {
          await verifyProductionShipmentInvoice(quote, request.headers.get('x-bling-token') || await getBlingToken());
        }));
      } catch (error) {
        if (error instanceof MelhorEnvioOAuthError) return json({ success: false, error: error.message }, error.status);
        if (error instanceof SandboxShipmentError) return json({ success: false, error: error.message, ...(error instanceof ProductionShipmentError && error.shipment ? { shipment: error.shipment } : {}) }, error.status);
        if (error instanceof BlingFiscalError) return json({ success: false, error: error.message }, error.status);
        console.error('Falha na integração de envio real:', error);
        return json({ success: false, error: 'Falha na comunicação. Reabra a tela de envio real para recuperar a solicitação e confira o painel oficial antes de repetir.' }, 502);
      }
    }
    if (path === '/bling/status' && request.method === 'GET') return json({ connected: Boolean(await getBlingToken()), hasToken: Boolean(await getBlingToken()), authorizeUrl: `https://www.bling.com.br/Api/v3/oauth/authorize?response_type=code&client_id=${env('BLING_CLIENT_ID')}&state=fresa_master` });
    if (path === '/bling/test-connection' && request.method === 'POST') return json(await testBling(body.token || await getBlingToken()));
    if (path === '/bling/natures' && request.method === 'GET') {
      try { return json({ success: true, natures: await listBlingNatures(await getBlingToken()) }); }
      catch (error) { console.error('Consulta de naturezas:', error); return json({ success: false, error: error instanceof Error ? error.message : 'Falha na consulta das naturezas.' }, 502); }
    }
    if (/^\/bling\/products\/\d+$/.test(path) && request.method === 'GET') {
      const token = request.headers.get('x-bling-token')?.replace(/^Bearer\s+/i, '') || await getBlingToken();
      if (!token) return json({ success: false, error: 'Conecte o Bling para consultar os dados fiscais do produto.' }, 401);
      const response = await fetchBlingApi(`https://api.bling.com.br/Api/v3/produtos/${path.split('/').pop()}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (!response.ok) return json({ success: false, error: formatBlingError(data, 'Não foi possível consultar o cadastro fiscal do produto.') }, response.status);
      if (!data.data?.id) return json({ success: false, error: 'O Bling não retornou o cadastro do produto.' }, 502);
      return json({ success: true, product: data.data });
    }
    if (path === '/bling/products' && request.method === 'GET') {
      const token = await getBlingToken() || request.headers.get('x-bling-token')?.replace(/^Bearer\s+/i, '') || url.searchParams.get('token') || '';
      if (!token) return json({ success: false, error: 'Token de API do Bling não configurado.' }, 400);
      const products: JsonObject[] = [];
      for (let page = 1; page <= 20; page += 1) {
        const response = await fetchBlingApi(`https://api.bling.com.br/Api/v3/produtos?pagina=${page}&limite=100`, { headers: { Authorization: `Bearer ${token.trim()}`, Accept: 'application/json' } });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) return json({ success: false, error: `Falha ao consultar produtos no Bling: ${data.error?.description || data.message || `HTTP ${response.status}`}. Verifique produtos:read.` }, response.status);
        const pageProducts = Array.isArray(data.data) ? data.data : [];
        const activeProducts = pageProducts.filter((p: JsonObject) => p.situacao !== 'I');
        products.push(...activeProducts);
        if (pageProducts.length < 100) break;
      }
      return json({ success: true, products });
    }
    if (path === '/bling/products' && request.method === 'POST') {
      const token = request.headers.get('x-bling-token')?.replace(/^Bearer\s+/i, '') || body.token || await getBlingToken();
      const product = body.product || {};
      const payload = await prepareBlingProduct(token, product);
      const response = await fetchBlingApi('https://api.bling.com.br/Api/v3/produtos', { method: 'POST', headers: { Authorization: `Bearer ${String(token).trim()}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(payload) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return json({ success: false, error: formatBlingError(data, 'O Bling recusou o cadastro do produto.'), details: data }, response.status);
      if (!/^[1-9]\d*$/.test(String(data.data?.id || ''))) return json({ success: false, error: 'O Bling não retornou o ID do produto. Atualize o catálogo e confira o cadastro antes de tentar criar novamente.' }, 502);
      return json({ success: true, product: { ...payload, ...data.data } }, 201);
    }
    if (path === '/bling/inventory-invoice/read' && request.method === 'POST') {
      try { return json(await extractInventoryInvoice(body, { apiKey: env('GEMINI_API_KEY'), model: env('GEMINI_MODEL') })); }
      catch (error) {
        if (error instanceof CadastralExtractionError) return json({ success: false, error: error.message }, error.status);
        console.error('Falha ao ler nota de remessa:', error);
        return json({ success: false, error: 'Não foi possível ler a nota de remessa.' }, 502);
      }
    }
    if (/^\/bling\/inventory\/(settings|configure|preview|movements|history)$/.test(path) && request.method === 'POST') {
      const token = request.headers.get('x-bling-token')?.replace(/^Bearer\s+/i, '') || await getBlingToken();
      const store = createInventoryStore(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), request.headers.get('authorization') || '');
      return json({ success: true, ...await handleInventoryAction(path.split('/').pop()!, body, token, store) });
    }
    if (path === '/bling/inventory' && request.method === 'GET') {
      const token = request.headers.get('x-bling-token')?.replace(/^Bearer\s+/i, '') || await getBlingToken();
      return json({ success: true, ...await listBlingInventory(token, Number(url.searchParams.get('page') || 1)) });
    }
    if (path === '/bling/sales' && request.method === 'GET') {
      const token = request.headers.get('x-bling-token')?.replace(/^Bearer\s+/i, '') || await getBlingToken();
      const result = await listBlingSales(token, Number(url.searchParams.get('year')), url.searchParams.get('month') ? Number(url.searchParams.get('month')) : null, Number(url.searchParams.get('page') || 1));
      return json({ success: true, ...result });
    }
    if (path === '/bling/resolve-products' && request.method === 'POST') {
      try {
        const resolved = await resolveBlingProducts(body.token || await getBlingToken(), body.items);
        return json({ success: true, ...resolved });
      } catch (error) {
        if (error instanceof BlingFiscalError) return json({ success: false, error: error.message, details: error.details }, error.status);
        throw error;
      }
    }
    if (path === '/bling/create-order' && request.method === 'POST') {
      let quote = body.quote;
      const token = body.token || await getBlingToken();
      if (!quote?.client) return json({ success: false, error: 'Dados do orçamento ou cliente não fornecidos.' }, 400);
      if (!token) return json({ success: false, error: 'Token de API do Bling não configurado.' }, 400);
      if (quote.bling?.orderId) return json({ success: false, error: 'Este orçamento já possui pedido vinculado no Bling. Continue a emissão no pedido existente.', blingOrderId: quote.bling.orderId }, 409);
      const nonFiscalIssues = blingReadinessIssues(quote, { checkNcm: false, checkFiscalReview: true });
      if (nonFiscalIssues.length) return json({ success: false, error: nonFiscalIssues.join(' '), issues: nonFiscalIssues }, 400);
      let nature;
      try { nature = await selectedBlingNature(token, quote.client); }
      catch (error) { return json({ success: false, error: error instanceof Error ? error.message : 'Confira a natureza da operação.' }, 400); }
      try {
        const resolved = await resolveBlingProducts(token, quote.items);
        quote = { ...quote, items: resolved.items, financials: { ...quote.financials, shippingAmount: blingFreight(quote.financials), insuranceAmount: 0 } };
      } catch (error) {
        if (error instanceof BlingFiscalError) return json({ success: false, error: error.message, blingDetails: error.details }, error.status);
        throw error;
      }
      const readiness = blingReadinessIssues(quote);
      if (readiness.length) return json({ success: false, error: readiness.join(' '), issues: readiness }, 400);
      const missing = (quote.items || []).filter((item: JsonObject) => String(item.ncm || '').replace(/\D/g, '').length !== 8 || Number(item.unitPrice) <= 0);
      if (missing.length) return json({ success: false, error: `Cadastre ou selecione no catálogo do Bling antes de emitir: ${missing.map((item: JsonObject) => item.description).join(', ')}.` }, 400);
      let salePayment;
      try { salePayment = await buildSalePayment(token, quote); }
      catch (error) {
        if (error instanceof BlingFiscalError) return json({ success: false, error: error.message, blingDetails: error.details }, error.status);
        throw error;
      }
      const doc = String(quote.client.document || '').replace(/\D/g, '');
      const payload = { numeroLoja: quote.id, data: quote.project?.date || new Date().toISOString().slice(0, 10), dataSaida: quote.project?.date || new Date().toISOString().slice(0, 10), contato: { nome: quote.client.name || 'Cliente Fresa Master', tipoPessoa: doc.length === 14 ? 'J' : 'F', numeroDocumento: doc || undefined, ie: quote.client.ie || '', email: quote.client.email || undefined, telefone: String(quote.client.phone || '').replace(/\D/g, '') || undefined, endereco: { endereco: quote.client.address || 'Rua de Entrega', numero: quote.client.number || 'S/N', complemento: quote.client.complement || undefined, bairro: quote.client.neighborhood || 'Centro', cep: String(quote.client.cep || '').replace(/\D/g, '') || undefined, municipio: quote.client.city || 'Curitiba', uf: quote.client.state || 'PR' } }, itens: quote.items.map((item: JsonObject, index: number) => ({ ...(/^\d+$/.test(String(item.sku || '')) ? { produto: { id: Number(item.sku) } } : {}), codigo: item.sku || `FM-${index + 1}`, descricao: item.description, unidade: item.unit || 'UN', quantidade: Number(item.quantity) || 1, valor: Number(item.unitPrice) || 0, ncm: item.ncm || '8207.70.10' })), transporte: { fretePorConta: 0, transportador: { nome: quote.shipping?.selectedOption?.carrier || 'Melhor Envio / Correios' }, frete: Number(quote.financials?.shippingAmount) || 0, etiqueta: buildShipTo(quote), volumes: [{ servico: quote.shipping?.selectedOption?.name || 'Sedex', pesoBruto: quote.shipping?.weightKg || 0.5 }] }, pagamento: { formaPagamento: { descricao: quote.financials?.paymentMethod || 'Pix' } }, observacoes: `Pedido gerado pelo aplicativo Fresa Master • Orçamento ${quote.id}.` };
      delete (payload as JsonObject).pagamento;
      payload.itens = buildSaleItems(quote.items).map((item) => ({ ...item, naturezaOperacao: { id: Number(nature.id) } }));
      Object.assign(payload, salePayment);
      const contactId = await resolveSaleContact(token, quote.client);
      (payload as JsonObject).contato = { id: contactId };
      const response = await fetchBlingApi('https://api.bling.com.br/Api/v3/pedidos/vendas', { method: 'POST', headers: { Authorization: `Bearer ${String(token).trim()}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return json({ success: false, error: formatBlingError(data), blingDetails: data }, response.status);
      const orderId = data?.data?.id || data?.id;
      if (!orderId) return json({ success: false, error: 'O Bling respondeu sem ID do pedido. Confira a venda no Bling antes de repetir.' }, 502);
      const orderNumber = data?.data?.numero || data?.numero || payload.numeroLoja;
      return json({ success: true, items: quote.items, blingOrderId: orderId, blingOrderNumber: orderNumber, blingOrderUrl: orderId ? `https://www.bling.com.br/b/vendas.php#edit/${orderId}` : undefined, message: `Pedido #${orderNumber} criado diretamente no Bling com sucesso!`, data });
    }
    if (path.startsWith('/bling/nfe/') && request.method === 'POST') {
      const token = body.token || await getBlingToken();
      const result = await handleBlingNfe(path.slice('/bling/nfe/'.length), body, token);
      return json(result.body, result.status);
    }
    if (path === '/bling/oauth/token-exchange' && request.method === 'POST') {
      const { code, clientId, clientSecret, redirectUri } = body;
      if (!code || !clientId || !clientSecret) return json({ success: false, error: 'Parâmetros obrigatórios ausentes: code, clientId e clientSecret.' }, 400);
      const credentials = btoa(`${String(clientId).trim()}:${String(clientSecret).trim()}`);
      const params = new URLSearchParams({ grant_type: 'authorization_code', code: String(code).trim() });
      if (redirectUri) params.set('redirect_uri', String(redirectUri).trim());
      const response = await fetch('https://bling.com.br/Api/v3/oauth/token', { method: 'POST', headers: { Authorization: `Basic ${credentials}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: params.toString() });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return json({ success: false, error: data.error_description || data.error || 'Erro ao obter token do Bling.', details: data }, response.status);
      return json({ success: true, accessToken: data.access_token, refreshToken: data.refresh_token, expiresIn: data.expires_in, tokenType: data.token_type });
    }
    if (path === '/bling/oauth/callback' && request.method === 'GET') {
      const params = url.searchParams;
      const code = params.get('code') || '';
      const error = params.get('error') || '';
      let connectedMsg = '';
      if (code && !error && env('BLING_CLIENT_ID') && env('BLING_CLIENT_SECRET')) {
        try {
          await blingTokenRequest(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: BLING_REDIRECT_URI }));
          connectedMsg = 'ok';
        } catch (err) {
          return html(`<!doctype html><meta charset="utf-8"><body style="font:16px system-ui;padding:32px"><h1>Falha ao conectar o Bling</h1><p>${String((err as Error).message).replace(/[<>&]/g, '')}</p></body>`, 400);
        }
      }
      if (connectedMsg) return html('<!doctype html><meta charset="utf-8"><title>Bling conectado</title><body style="font:18px system-ui;background:#0f172a;color:#f8fafc;display:grid;place-items:center;min-height:100vh;margin:0"><main style="text-align:center"><h1>Bling conectado com sucesso!</h1><p>Pode fechar esta aba e voltar ao app da Fresa Master.</p></main></body>');
      const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] || char));
      return html(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Autorização Bling - Fresa Master</title><body style="font:16px system-ui;background:#0f172a;color:#f8fafc;display:grid;place-items:center;min-height:100vh;margin:0"><main style="max-width:560px;padding:32px;background:#1e293b;border:1px solid #334155"><h1>${error ? 'Erro na autorização' : 'Autorização recebida'}</h1><p>${escape(error || 'O Bling autorizou a integração Fresa Master.')}</p><code id="code">${escape(code)}</code></main><script>const code=${JSON.stringify(code)};if(code&&window.opener)window.opener.postMessage({type:'BLING_AUTH_CODE',code},'*');</script></body></html>`);
    }
    if (path === '/shipping/test-melhor-envio' && request.method === 'POST') {
      if (body.isSandbox) return json({ success: false, connected: false, error: 'O ambiente Sandbox foi desativado. Use a conexão de produção do Melhor Envio.' }, 410);
      const token = await getProductionMelhorEnvioToken();
      if (!token) return json({ success: false, connected: false, message: 'Nenhum token do Melhor Envio fornecido.' }, 400);
      const host = 'https://melhorenvio.com.br';
      const response = await fetch(`${host}/api/v2/me`, { headers: { Authorization: `Bearer ${String(token).trim()}`, Accept: 'application/json', 'User-Agent': 'FresaMaster (fresamaster0@gmail.com)' } });
      if (!response.ok) return json({ success: false, connected: false, message: response.status === 401 ? 'Token não autorizado ou expirado.' : `Melhor Envio retornou HTTP ${response.status}.` });
      const user = await response.json();
      return json({ success: true, connected: true, user: { name: user.firstname ? `${user.firstname} ${user.lastname || ''}`.trim() : user.name || 'Usuário', email: user.email, company: user.company_name, environment: 'Produção (Oficial)' }, calculationActive: true, message: `Conectado à conta de produção do Melhor Envio (${user.email}).` });
    }
    if (path === '/shipping/melhor-envio/authorize' && request.method === 'POST') {
      const authorizationUrl = await beginProductionOAuth(melhorEnvioOAuthConfig());
      return json({ success: true, authorizationUrl });
    }
    if (path === '/shipping/melhor-envio/exchange-code' && request.method === 'POST') {
      return json({ success: false, error: 'Use o fluxo autenticado /shipping/melhor-envio/authorize e o callback validado; tokens não são retornados ao navegador.' }, 410);
    }
    if (path === '/shipping/melhor-envio/callback' && request.method === 'GET') {
      const code = url.searchParams.get('code') || '';
      const state = url.searchParams.get('state') || '';
      const providerError = url.searchParams.get('error') || '';
      let message = providerError ? 'O Melhor Envio não autorizou a conexão. Volte ao app e tente novamente.' : 'A conta foi conectada. Os tokens ficaram armazenados no servidor.';
      let title = providerError ? 'Autorização não concluída' : 'Conexão concluída';
      let status = 200;
      if (!providerError) {
        try { await completeProductionOAuth(melhorEnvioOAuthConfig(), code, state); }
        catch (error) {
          status = error instanceof MelhorEnvioOAuthError ? error.status : 500;
          message = error instanceof Error ? error.message : 'Falha ao concluir a conexão OAuth.';
          title = 'Não foi possível conectar';
        }
      }
      const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] || char));
      return html(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · Fresa Master</title><body style="font:16px system-ui;background:#0f172a;color:#f8fafc;display:grid;place-items:center;min-height:100vh;margin:0"><main style="max-width:560px;padding:32px;background:#1e293b;border:1px solid #334155;border-radius:16px"><h1>${escape(title)}</h1><p>${escape(message)}</p><p>Feche esta aba e volte ao Fresa Master para testar a conexão.</p></main></body></html>`, status);
    }
    return json({ success: false, error: 'Rota não encontrada.' }, 404);
  } catch (error) {
    if (error instanceof MelhorEnvioOAuthError) return json({ success: false, error: error.message }, error.status);
    if (error instanceof BlingFiscalError) return json({ success: false, error: error.message, blingDetails: error.details }, error.status);
    return json({ success: false, error: error instanceof Error ? error.message : 'Erro interno da função.' }, 500);
  }
}

if (edge) edge.serve(route);
