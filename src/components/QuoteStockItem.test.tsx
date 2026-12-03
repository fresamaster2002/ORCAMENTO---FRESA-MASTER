import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { QuoteStockItem, type QuoteMinimums, type QuoteStock } from './QuoteStockItem';
import type { QuoteItem } from '../types';

const item: QuoteItem = { id: 'item', description: 'Fresa 6x22', blingProductId: '1', sku: 'FM-1', quantity: 3, unit: 'un', unitPrice: 1, totalPrice: 3 };
const stock: QuoteStock = {
  status: 'ready', depositId: '10', depositName: 'Geral', checkedAt: new Date(),
  products: [{ id: '1', name: 'Fresa 6x22', sku: 'FM-1', balance: { physical: 100, virtual: 90, deposits: [{ id: '10', physical: 15, virtual: 14 }, { id: '20', physical: 85, virtual: 76 }] } }],
};
const minimums: QuoteMinimums = { status: 'ready', values: { '1': 10 } };
const renderHtml = (value: QuoteStock, entry = item, limits: QuoteMinimums = minimums) => renderToStaticMarkup(<QuoteStockItem item={entry} stock={value} minimums={limits} onOpenCatalog={() => {}} />);
const render = (value: QuoteStock, entry = item, limits: QuoteMinimums = minimums) => renderHtml(value, entry, limits).replace(/<[^>]+>/g, '');

test('mostra o saldo físico do depósito configurado junto ao item', () => {
  assert.match(render(stock), /Estoque físico \(Geral\): 15/);
  assert.match(render(stock, { ...item, quantity: 16 }), /Quantidade do item acima do saldo consultado/);
});

test('não inventa saldo para produto ou depósito não identificado', () => {
  assert.match(render({ ...stock, depositId: '30' }), /Estoque físico \(Geral\): Não informado/);
  assert.match(render(stock, { ...item, sku: 'OUTRO' }), /Estoque indisponível/);
  assert.doesNotMatch(render(stock, { ...item, sku: 'OUTRO' }), /Estoque físico \(Geral\): 15/);
});

test('cores seguem o mínimo cadastrado e a quantidade solicitada', () => {
  const lowMinimums: QuoteMinimums = { status: 'ready', values: { '1': 15 } };
  assert.match(renderHtml(stock), /bg-emerald-50/);
  assert.match(render(stock), /Acima do mínimo/);
  assert.match(renderHtml(stock, item, lowMinimums), /bg-amber-50/);
  assert.match(render(stock, item, lowMinimums), /Precisa repor/);
  assert.match(renderHtml(stock, { ...item, quantity: 16 }), /bg-amber-50/);
  const empty: QuoteStock = { ...stock, products: [{ ...stock.products[0], balance: { physical: 0, virtual: 0, deposits: [{ id: '10', physical: 0, virtual: 0 }] } }] };
  assert.match(renderHtml(empty), /bg-rose-50/);
  assert.match(render(empty), /Sem estoque/);
  const noMinimum: QuoteMinimums = { status: 'ready', values: {} };
  assert.match(render(stock, item, noMinimum), /Mínimo não definido/);
  assert.doesNotMatch(renderHtml(stock, item, noMinimum), /bg-emerald-50/);
  assert.match(render(stock, item, { status: 'error', message: 'Falha' }), /Mínimo indisponível/);
});
