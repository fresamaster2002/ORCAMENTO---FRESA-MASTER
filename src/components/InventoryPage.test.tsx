import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InventoryDirectionPicker } from './InventoryDirectionPicker';
import { InventoryPage } from './InventoryPage';

test('estoque oferece movimentação conferida, configuração de depósito e leitura de foto/PDF', () => {
  const html = renderToStaticMarkup(<InventoryPage ownerId="owner" />);
  assert.match(html, /Estoque no Bling/);
  assert.match(html, /Consultar quantidades/);
  assert.match(html, /Movimentar estoque/);
  assert.match(html, /Movimentação manual/);
  assert.match(html, /Foto ou PDF com IA/);
  assert.match(html, /id="inventory-consult"><section/);
  assert.match(html, /id="inventory-move" hidden=""/);
  assert.match(html, /Entradas e saídas pelo app/);
  assert.match(html, /Salvar depósito físico/);
  assert.match(html, /Conferir saldo e movimentação/);
  assert.match(html, /Entrada ou saída por foto ou PDF/);
  assert.match(html, /Tipo de movimentação do documento/);
  assert.match(html, /Selecione entrada ou saída/);
  assert.match(html, /Adicionar produtos ao estoque/);
  assert.match(html, /Retirar produtos do estoque/);
  assert.match(html, /Pesquisar produto/);
  assert.match(html, /Não há entrada no Full/);
  assert.match(html, /Últimas 50 movimentações/);
  assert.match(html, /Consultar estoque/);
  assert.match(html, /Reposição do estoque físico/);
  assert.match(html, /Pesquisar produto ou código/);
  assert.match(html, /Produtos e saldos de estoque/);
  assert.match(html, /Sem estoque/);
  assert.match(html, /Precisam repor/);
  assert.match(html, /Saldo não informado/);
  assert.match(html, /Sem mínimo definido/);
  assert.doesNotMatch(html, /Consulta somente leitura/);
  assert.doesNotMatch(html, /Confirmar saída no Bling/);
});

test('seletor de direção permite exigir escolha antes de anexar documento', () => {
  const html = renderToStaticMarkup(<InventoryDirectionPicker label="Movimentação" value="" onChange={() => {}} />);
  assert.match(html, /value="E"/);
  assert.match(html, /value="S"/);
  assert.doesNotMatch(html, /checked/);
});
