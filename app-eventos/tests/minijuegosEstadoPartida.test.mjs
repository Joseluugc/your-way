import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acabaDeTerminar,
  crearEstadoInicial,
  reducirPartida,
} from '../src/domain/minijuegos/estadoPartida.ts';

const mensaje = (m) => ({ tipo: 'mensaje', mensaje: m });
const LISTO = mensaje({ tipo: 'listo' });
const hud = (score) => mensaje({ tipo: 'hud', score, lives: null, level: 1 });
const fin = (finalScore) => mensaje({ tipo: 'fin', finalScore });

function aplicar(estado, ...acciones) {
  return acciones.reduce(reducirPartida, estado);
}

const jugando = (limiteSegundos) => aplicar(crearEstadoInicial({ juegoDisponible: true, limiteSegundos }), LISTO);

test('una partida empieza cargando y pasa a jugando con listo', () => {
  const inicial = crearEstadoInicial({ juegoDisponible: true });
  assert.equal(inicial.fase, 'cargando');
  assert.equal(inicial.segundosRestantes, null);
  assert.equal(reducirPartida(inicial, LISTO).fase, 'jugando');
});

test('un juego que no está en el catálogo empieza en no_disponible', () => {
  assert.equal(crearEstadoInicial({ juegoDisponible: false }).fase, 'no_disponible');
});

test('limiteSegundos debe ser un entero mayor que 0', () => {
  for (const limiteSegundos of [0, -5, 1.5, Number.NaN]) {
    assert.throws(() => crearEstadoInicial({ juegoDisponible: true, limiteSegundos }), RangeError);
  }
  assert.equal(crearEstadoInicial({ juegoDisponible: true, limiteSegundos: 60 }).segundosRestantes, 60);
});

test('el HUD guarda la última puntuación', () => {
  const estado = aplicar(jugando(), hud(10), hud(40));
  assert.deepEqual(estado.ultimoHud, { score: 40, lives: null, level: 1 });
});

test('finalScore se fija una sola vez aunque llegue fin varias veces', () => {
  const antes = jugando();
  const terminado = reducirPartida(antes, fin(120));
  assert.equal(terminado.fase, 'fin');
  assert.equal(terminado.finalScore, 120);
  assert.ok(acabaDeTerminar(antes, terminado));

  const otraVez = reducirPartida(terminado, fin(999));
  assert.equal(otraVez, terminado);
  assert.equal(acabaDeTerminar(terminado, otraVez), false);
});

test('al agotarse el tiempo termina con la puntuación del último HUD', () => {
  const estado = aplicar(jugando(2), hud(35), { tipo: 'tick' });
  assert.equal(estado.fase, 'jugando');
  assert.equal(estado.segundosRestantes, 1);

  const terminado = reducirPartida(estado, { tipo: 'tick' });
  assert.equal(terminado.fase, 'fin');
  assert.equal(terminado.segundosRestantes, 0);
  assert.equal(terminado.finalScore, 35);
});

test('si se agota el tiempo sin HUD la puntuación final es 0', () => {
  const terminado = aplicar(jugando(1), { tipo: 'tick' });
  assert.equal(terminado.finalScore, 0);
});

test('tick no descuenta en pausa, cargando ni sin límite', () => {
  const pausado = aplicar(jugando(5), { tipo: 'pausar' }, { tipo: 'tick' }, { tipo: 'tick' });
  assert.equal(pausado.fase, 'pausa');
  assert.equal(pausado.segundosRestantes, 5);

  const reanudado = aplicar(pausado, { tipo: 'reanudar' }, { tipo: 'tick' });
  assert.equal(reanudado.fase, 'jugando');
  assert.equal(reanudado.segundosRestantes, 4);

  const cargando = aplicar(crearEstadoInicial({ juegoDisponible: true, limiteSegundos: 5 }), { tipo: 'tick' });
  assert.equal(cargando.segundosRestantes, 5);

  const sinLimite = aplicar(jugando(), { tipo: 'tick' });
  assert.equal(sinLimite.segundosRestantes, null);
  assert.equal(sinLimite.fase, 'jugando');
});

test('pausar y reanudar solo cambian entre jugando y pausa', () => {
  const cargando = crearEstadoInicial({ juegoDisponible: true });
  assert.equal(reducirPartida(cargando, { tipo: 'pausar' }).fase, 'cargando');
  assert.equal(reducirPartida(jugando(), { tipo: 'reanudar' }).fase, 'jugando');
});

test('los estados finales no cambian con ninguna acción', () => {
  const acciones = [
    LISTO,
    hud(5),
    fin(1),
    mensaje({ tipo: 'error', mensaje: 'x' }),
    { tipo: 'pausar' },
    { tipo: 'reanudar' },
    { tipo: 'tick' },
    { tipo: 'error_webview' },
    { tipo: 'timeout_carga' },
  ];
  const finales = [
    reducirPartida(jugando(), fin(7)),
    reducirPartida(jugando(), { tipo: 'error_webview' }),
    crearEstadoInicial({ juegoDisponible: false }),
  ];
  for (const estado of finales) {
    for (const accion of acciones) {
      assert.equal(reducirPartida(estado, accion), estado, `${estado.fase} + ${accion.tipo}`);
    }
  }
});

test('timeout_carga solo falla mientras se carga y permite reintentar', () => {
  const fallo = reducirPartida(crearEstadoInicial({ juegoDisponible: true }), { tipo: 'timeout_carga' });
  assert.equal(fallo.fase, 'error');
  assert.equal(fallo.errorAntesDeEmpezar, true);

  assert.equal(reducirPartida(jugando(), { tipo: 'timeout_carga' }).fase, 'jugando');
});

test('un error después de empezar no permite reintentar', () => {
  const antes = reducirPartida(crearEstadoInicial({ juegoDisponible: true }), mensaje({ tipo: 'error', mensaje: 'x' }));
  assert.equal(antes.errorAntesDeEmpezar, true);

  const durante = reducirPartida(jugando(), { tipo: 'error_webview' });
  assert.equal(durante.fase, 'error');
  assert.equal(durante.errorAntesDeEmpezar, false);

  const enPausa = reducirPartida(aplicar(jugando(), { tipo: 'pausar' }), mensaje({ tipo: 'error', mensaje: 'x' }));
  assert.equal(enPausa.errorAntesDeEmpezar, false);
});
