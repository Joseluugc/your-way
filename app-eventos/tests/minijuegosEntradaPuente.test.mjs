import assert from 'node:assert/strict';
import test from 'node:test';
import { crearEntradaPuente } from '../minijuegos/runtime/entradaPuente.ts';

test('una pulsación activa isDown y wasPressed hasta el final del paso', () => {
  const entrada = crearEntradaPuente();
  entrada.aplicar('ArrowLeft', true);
  assert.ok(entrada.isDown('ArrowLeft'));
  assert.ok(entrada.wasPressed('ArrowLeft'));

  entrada.endStep();
  assert.ok(entrada.isDown('ArrowLeft'), 'mantener pulsado sigue activo');
  assert.equal(entrada.wasPressed('ArrowLeft'), false);
});

test('una tecla ya pulsada no vuelve a contar como pulsación', () => {
  const entrada = crearEntradaPuente();
  entrada.aplicar('Space', true);
  entrada.endStep();
  entrada.aplicar('Space', true);
  assert.equal(entrada.wasPressed('Space'), false);
});

test('soltar desactiva isDown pero conserva wasPressed hasta endStep', () => {
  const entrada = crearEntradaPuente();
  entrada.aplicar('ArrowUp', true);
  entrada.aplicar('ArrowUp', false);
  assert.equal(entrada.isDown('ArrowUp'), false);
  assert.ok(entrada.wasPressed('ArrowUp'), 'un toque rápido no se pierde');
});

test('liberarTodas suelta todas las teclas', () => {
  const entrada = crearEntradaPuente();
  entrada.aplicar('ArrowLeft', true);
  entrada.aplicar('ArrowDown', true);
  entrada.liberarTodas();
  for (const code of ['ArrowLeft', 'ArrowDown']) {
    assert.equal(entrada.isDown(code), false);
    assert.equal(entrada.wasPressed(code), false);
  }
});
