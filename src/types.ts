import type { ProductionShipment } from '../supabase/functions/_shared/productionShipment';

export interface ClientInfo {
  name: string; // Razão Social ou Nome Completo
  tradeName?: string; // Nome Fantasia
  company?: string;
  email?: string;
  phone?: string;
  document?: string; // CPF ou CNPJ
  ie?: string; // Inscrição Estadual ou "ISENTO" confirmado
  fiscalReviewKey?: string;
  fiscalCondition?: 'contributor' | 'non-contributor' | 'exempt' | 'unknown';
  operationNature?: { id: string; description: string };
  registrationLookup?: {
    document: string;
    state: string;
    ie: string;
    cnpjStatus: string;
    cnpjStatusCode: string;
    ieStatus: 'active' | 'inactive' | 'unknown';
    consultedAt: string;
    source: string;
  };
  cep?: string;
  address?: string; // Logradouro (Rua/Av)
  number?: string;
  complement?: string;
  neighborhood?: string; // Bairro
  city?: string;
  state?: string; // UF
}

export interface ShippingOption {
  melhorEnvioEnvironment?: 'sandbox' | 'production';
  service: 'SEDEX' | 'PAC' | 'JADLOG_PACKAGE' | 'RETIRADA' | 'PROPRIO' | 'MOTOBOY' | 'CONTA_FRESA';
  name: string;
  carrier: string;
  price: number;
  deliveryDays: number;
  selected?: boolean;
  insuranceIncluded?: boolean;
  insuranceCost?: number; // Custo do seguro de carga
  withInsurancePrice?: number; // Preço com seguro incluído
  withoutInsurancePrice?: number; // Preço base sem seguro
  melhorEnvioServiceId?: number;
  isRealTimeMelhorEnvio?: boolean;
}

export interface PackageDimensions {
  height: number; // Altura em cm (padrão Correios min 2cm ou 5cm caixa)
  width: number;  // Largura em cm (min 11cm Correios)
  length: number; // Comprimento em cm (min 16cm Correios)
}

// Endereço de entrega diferente do endereço fiscal (Cartão CNPJ). O CEP fica em ShippingInfo.destinationCep.
export interface DeliveryAddress {
  enabled: boolean;
  recipient?: string; // Nome de quem recebe (opcional)
  address?: string;
  number?: string;
  complement?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
}

export interface ShippingInfo {
  cepWarningAcknowledgement?: { fingerprint: string; acknowledgedAt: string };
  originCep: string;
  destinationCep: string;
  deliveryAddress?: DeliveryAddress;
  weightKg?: number; // Peso estimado da encomenda em kg (padrão 0,5 kg)
  weightDescription?: string; // Detalhamento do peso das fresas e embalagem
  packageDimensions?: PackageDimensions;
  customShippingAmount?: number; // Valor de frete personalizado/próprio
  customShippingName?: string;   // Nome da transportadora/modalidade própria
  insuranceEnabled?: boolean;    // Se o envio vai com seguro ou sem seguro
  declaredValue?: number;        // Valor declarado das ferramentas para o seguro
  insuranceAmount?: number;      // Valor calculado do seguro
  selectedOption?: ShippingOption;
  options: ShippingOption[];
}

export interface BlingCatalogProduct {
  id: string;
  sku: string;
  description: string;
  category: string;
  unitPrice: number;
  unit: string;
  ncm: string;
  weightGrams: number;
  cutDiameterMm?: number;
  shankDiameterMm?: number;
  cutLengthMm?: number;
  tags: string[];
}

export interface ProjectInfo {
  title: string;
  category: string;
  description: string;
  deadline?: string;
  validityDays: number;
  date: string;
}

export interface QuoteItem {
  id: string;
  description: string;
  category?: string;
  sku?: string;
  blingProductId?: string; // ID interno do produto no Bling, independente do SKU
  ncm?: string; // Classificação fiscal confirmada por produto
  quantity: number;
  unit: string;
  unitPrice: number;
  totalPrice: number;
  notes?: string;
}

export interface Financials {
  subtotal: number;
  shippingAmount: number;
  insuranceAmount?: number;
  discountPercentage: number;
  discountAmount: number;
  taxPercentage: number;
  taxAmount: number;
  totalAmount: number;
  paymentTerms: string;
  paymentMethod: string;
}

export interface ManualPayment {
  id: string;
  amount: number;
  date: string;
  method: string;
  recordedAt: string;
  voidedAt?: string;
}

export interface CommercialTracking {
  payments?: ManualPayment[];
  notes?: string;
  nextContactDate?: string;
  lastContactDate?: string;
}

export type SaveCommercialTracking = (quoteId: string, update: (quote: QuoteData) => CommercialTracking) => Promise<void>;

export interface QuoteData {
  inventory?: {
    status: 'pending' | 'completed' | 'attention';
    operationId?: string;
    signature: string;
    message?: string;
  };
  commercial?: CommercialTracking;
  productionShipment?: ProductionShipment;
  id: string;
  status: 'draft' | 'sent' | 'approved' | 'rejected';
  client: ClientInfo;
  project: ProjectInfo;
  items: QuoteItem[];
  shipping: ShippingInfo;
  financials: Financials;
  observations: string[];
  notesForClient: string;
  createdAt: string;
  bling?: {
    orderId?: string | number;
    orderNumber?: string | number;
    orderUrl?: string;
    orderSnapshot?: string;
    nfe?: BlingNfe;
  };
  sandboxShipment?: {
    id: string | null;
    protocol: string | null;
    createdAt: string;
    paymentStatus?: 'pending' | 'processing' | 'paid' | 'unknown' | 'unavailable';
    checkoutRequestedAt?: string;
    paymentCheckedAt?: string;
    paidAt?: string | null;
    purchaseId?: string | null;
    purchaseProtocol?: string | null;
  };
}

export interface BlingNfe {
  id: string | number;
  numero?: string;
  serie?: number;
  situacao?: number;
  chaveAcesso?: string;
  linkDanfe?: string;
  linkXml?: string;
  transmissionRequestedAt?: string;
}

export interface ExtractQuoteRequest {
  text: string;
  currentQuote?: Partial<QuoteData>;
  customInstructions?: string;
}

export interface ExtractQuoteResponse {
  success: boolean;
  quote: QuoteData;
  missingInfo: string[];
  confidence: number;
  summary: string;
}

export interface ExtractCadastralRequest {
  text: string;
  currentClient?: Partial<ClientInfo>;
}

export interface ExtractCadastralResponse {
  success: boolean;
  client: ClientInfo;
  summary: string;
  warnings?: string[];
  evidence?: Record<string, string>;
  verification?: 'single-read' | 'double-read' | 'unavailable';
}

export interface GenerateProposalRequest {
  quote: QuoteData;
  tone?: 'professional' | 'friendly' | 'formal';
  channel?: 'whatsapp' | 'email';
}

export interface GenerateProposalResponse {
  success: boolean;
  messageText: string;
}
