import { BlingFiscalError, requestBling } from './blingFiscal.ts';

type Data = Record<string, unknown>;
const object = (value: unknown): Data => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};
const id = (value: unknown) => /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? String(value) : '';
const quantity = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;

export async function listBlingInventory(token: string, page: number) {
  if (!token) throw new BlingFiscalError('Conecte o Bling antes de consultar o estoque.', 401);
  if (!Number.isInteger(page) || page < 1 || page > 100) throw new BlingFiscalError('Selecione uma página válida.');
  const productsResponse = await requestBling(token, `/produtos?pagina=${page}&limite=100`);
  if (!Array.isArray(productsResponse.data) || productsResponse.data.length > 100) throw new BlingFiscalError('O Bling retornou uma página inválida de produtos.', 502);
  const products = productsResponse.data.map((value) => {
    const product = object(value);
    const productId = id(product.id);
    if (!productId || typeof product.nome !== 'string' || !product.nome.trim()) throw new BlingFiscalError('O Bling retornou um produto sem identificação válida.', 502);
    return { id: productId, name: product.nome, sku: typeof product.codigo === 'string' ? product.codigo : '', active: product.situacao !== 'I' };
  });
  if (new Set(products.map((product) => product.id)).size !== products.length) throw new BlingFiscalError('O Bling retornou produtos duplicados na mesma página.', 502);
  const active = products.filter((product) => product.active);
  const balances = new Map<string, { physical: number | null; virtual: number | null; deposits: { id: string; physical: number | null; virtual: number | null }[] }>();
  if (active.length) {
    const params = new URLSearchParams();
    active.forEach((product) => params.append('idsProdutos[]', product.id));
    const response = await requestBling(token, `/estoques/saldos?${params}`);
    if (!Array.isArray(response.data)) throw new BlingFiscalError('O Bling não retornou uma lista válida de saldos.', 502);
    const expected = new Set(active.map((product) => product.id));
    for (const raw of response.data) {
      const balance = object(raw);
      const productId = id(object(balance.produto).id);
      if (!expected.has(productId) || balances.has(productId) || !Array.isArray(balance.depositos)) throw new BlingFiscalError('O Bling retornou saldos inconsistentes. Confira os produtos no ERP.', 502);
      const deposits = balance.depositos.map((rawDeposit) => {
        const deposit = object(rawDeposit);
        const depositId = id(deposit.id);
        if (!depositId) throw new BlingFiscalError('O Bling retornou um depósito sem identificação válida.', 502);
        return { id: depositId, physical: quantity(deposit.saldoFisico), virtual: quantity(deposit.saldoVirtual) };
      });
      if (new Set(deposits.map((deposit) => deposit.id)).size !== deposits.length) throw new BlingFiscalError('O Bling retornou depósitos duplicados para um produto.', 502);
      balances.set(productId, { physical: quantity(balance.saldoFisicoTotal), virtual: quantity(balance.saldoVirtualTotal), deposits });
    }
  }
  return {
    products: active.map((product) => ({ id: product.id, name: product.name, sku: product.sku, balance: balances.get(product.id) ?? null })),
    page, hasMore: products.length === 100, limitReached: page === 100 && products.length === 100,
  };
}
