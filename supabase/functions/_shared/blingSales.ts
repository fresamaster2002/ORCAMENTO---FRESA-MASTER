import { BlingFiscalError, requestBling } from './blingFiscal.ts';

type RecordData = Record<string, unknown>;
const object = (value: unknown): RecordData => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordData : {};

export async function listBlingSales(token: string, year: number, month: number | null, page: number) {
  if (!token) throw new BlingFiscalError('Conecte o Bling antes de consultar pedidos.', 401);
  if (!Number.isInteger(year) || year < 1000 || year > 9999 || month !== null && (!Number.isInteger(month) || month < 1 || month > 12)
    || !Number.isInteger(page) || page < 1 || page > 100) throw new BlingFiscalError('Selecione um período e uma página válidos.');
  const first = `${year}-${String(month || 1).padStart(2, '0')}-01`;
  const lastMonth = month || 12;
  const lastDay = new Date(Date.UTC(year, lastMonth, 0)).getUTCDate();
  const last = `${year}-${String(lastMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  const params = new URLSearchParams({ pagina: String(page), limite: '100', dataInicial: first, dataFinal: last });
  const response = await requestBling(token, `/pedidos/vendas?${params}`);
  if (!Array.isArray(response.data) || response.data.length > 100) throw new BlingFiscalError('O Bling não retornou uma página válida de pedidos.', 502);
  const sales = response.data.map((value) => {
    const sale = object(value);
    const contact = object(sale.contato);
    const situation = object(sale.situacao);
    const date = String(sale.data || '');
    const parsedDate = new Date(`${date}T12:00:00Z`);
    if (!/^[1-9]\d*$/.test(String(sale.id || '')) || !Number.isSafeInteger(Number(sale.id))
      || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date || date < first || date > last
      || typeof sale.total !== 'number' || !Number.isFinite(sale.total) || sale.total < 0) {
      throw new BlingFiscalError('O Bling retornou um pedido sem identificação, data ou valor válidos. Confira a consulta no ERP.', 502);
    }
    return {
      id: String(sale.id), number: String(sale.numero || ''), storeNumber: String(sale.numeroLoja || ''),
      date: String(sale.data), total: sale.total, client: String(contact.nome || ''),
      document: String(contact.numeroDocumento || ''), situation: String(situation.valor ?? situation.id ?? ''),
    };
  });
  return { sales, page, hasMore: response.data.length === 100, limitReached: page === 100 && response.data.length === 100 };
}
