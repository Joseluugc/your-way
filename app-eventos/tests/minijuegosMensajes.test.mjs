import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parsearMensajeDesdeJuego,
  parsearMensajeHaciaJuego,
  serializarMensajeHaciaJuego,
} from '../src/domain/minijuegos/mensajes.ts';

const json = (valor) => JSON.stringify(valor);

test('acepta los cuatro mensajes válidos desde el juego', () => {
  assert.deepEqual(parsearMensajeDesdeJuego(json({ tipo: 'listo' })), { tipo: 'listo' });
  assert.deepEqual(parsearMensajeDesdeJuego(json({ tipo: 'hud', score: 30, lives: null, level: 2 })), {
    tipo: 'hud',
    score: 30,
    lives: null,
    level: 2,
  });
  assert.deepEqual(parsearMensajeDesdeJuego(json({ tipo: 'hud', score: 0, lives: 3, level: 1 }))?.lives, 3);
  assert.deepEqual(parsearMensajeDesdeJuego(json({ tipo: 'fin', finalScore: 120 })), { tipo: 'fin', finalScore: 120 });
  assert.deepEqual(parsearMensajeDesdeJuego(json({ tipo: 'error', mensaje: 'boom' })), { tipo: 'error', mensaje: 'boom' });
});

test('rechaza JSON mal formado y valores que no son objetos', () => {
  for (const datos of ['', '{', 'null', '42', '"fin"', '[]']) {
    assert.equal(parsearMensajeDesdeJuego(datos), null, datos);
  }
});

test('rechaza tipos desconocidos', () => {
  assert.equal(parsearMensajeDesdeJuego(json({ tipo: 'trampa', finalScore: 1 })), null);
  assert.equal(parsearMensajeDesdeJuego(json({ finalScore: 1 })), null);
});

test('rechaza puntuaciones negativas, decimales o no numéricas', () => {
  for (const finalScore of [-1, 1.5, '10', null, Number.NaN, undefined]) {
    assert.equal(parsearMensajeDesdeJuego(json({ tipo: 'fin', finalScore })), null, String(finalScore));
  }
  assert.equal(parsearMensajeDesdeJuego(json({ tipo: 'hud', score: -5, lives: null, level: 1 })), null);
  assert.equal(parsearMensajeDesdeJuego(json({ tipo: 'hud', score: 5, lives: 1.5, level: 1 })), null);
  assert.equal(parsearMensajeDesdeJuego(json({ tipo: 'hud', score: 5, lives: null, level: '1' })), null);
  assert.equal(parsearMensajeDesdeJuego(json({ tipo: 'hud', score: 5, level: 1 })), null);
});

test('rechaza un error sin mensaje de texto', () => {
  assert.equal(parsearMensajeDesdeJuego(json({ tipo: 'error' })), null);
});

test('los mensajes hacia el juego se serializan y se vuelven a leer igual', () => {
  const mensajes = [
    { tipo: 'tecla', code: 'ArrowLeft', pulsada: true },
    { tipo: 'tecla', code: 'Space', pulsada: false },
    { tipo: 'pausa', pausado: true },
  ];
  for (const mensaje of mensajes) {
    assert.deepEqual(parsearMensajeHaciaJuego(serializarMensajeHaciaJuego(mensaje)), mensaje);
  }
});

test('rechaza mensajes hacia el juego con teclas o campos no válidos', () => {
  assert.equal(parsearMensajeHaciaJuego(json({ tipo: 'tecla', code: 'KeyQ', pulsada: true })), null);
  assert.equal(parsearMensajeHaciaJuego(json({ tipo: 'tecla', code: 'ArrowUp', pulsada: 'si' })), null);
  assert.equal(parsearMensajeHaciaJuego(json({ tipo: 'pausa' })), null);
  assert.equal(parsearMensajeHaciaJuego(json({ tipo: 'reiniciar' })), null);
  assert.equal(parsearMensajeHaciaJuego('no es json'), null);
});
