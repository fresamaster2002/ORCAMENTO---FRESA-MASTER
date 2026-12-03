import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InventoryPage } from './InventoryPage';

test('estoque oferece movimentação conferida, configuração de depósito e leitura de foto/PDF', () => {
  const html = renderToStaticMarkup(<InventoryPage ownerId="owner" />);
  assert.match(html, /Estoque no Bling/);
  assert.match(html, /Entradas e saídas pelo app/);
  assert.match(html, /Salvar depósito físico/);
  assert.match(html, /Conferir saldo e movimentação/);
  assert.match(html, /Baixa por foto ou PDF/);
  assert.match(html, /sem entrada no Full/);
  assert.match(html, /Últimas 50 movimentações/);
  assert.match(html, /Consultar estoque/);
  assert.match(html, /Reposição do estoque físico/);
  assert.doesNotMatch(html, /Consulta somente leitura/);
  assert.doesNotMatch(html, /Confirmar saída no Bling/);
});
