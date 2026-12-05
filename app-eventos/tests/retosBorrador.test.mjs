import assert from 'node:assert/strict';
import test from 'node:test';
import {
  anadirOpcion,
  anadirPregunta,
  borradorDesdeReto,
  quitarOpcion,
  quitarPregunta,
  retoDesdeBorrador,
} from '../src/domain/retos/borrador.ts';
import { RetoError, validarReto } from '../src/domain/retos/reto.ts';

const CUESTIONARIO = {
  id: 'r1',
  standId: 's1',
  tipo: 'CUESTIONARIO',
  preguntas: [{ enunciado: '¿2+2?', opciones: ['3', '4'], correcta: 1 }],
  aciertosMinimos: 1,
  segundosPorPregunta: 20,
};

test('[US-13.2] un stand sin reto empieza con un cuestionario de una pregunta vacía', () => {
  const borrador = borradorDesdeReto(null, 's1');
  assert.equal(borrador.id, null);
  assert.equal(borrador.tipo, 'CUESTIONARIO');
  assert.deepEqual(borrador.preguntas, [{ enunciado: '', opciones: ['', ''], correcta: 0 }]);
  assert.equal(borrador.minijuegoId, 'serpentina');
});

test('[US-13.2] el borrador de un reto existente vuelve al mismo reto', () => {
  const borrador = borradorDesdeReto(CUESTIONARIO, 's1');
  assert.deepEqual(retoDesdeBorrador(borrador, 'r1'), CUESTIONARIO);

  const minijuego = { id: 'r2', standId: 's1', tipo: 'MINIJUEGO', minijuegoId: 'caida', puntuacionMinima: 30, limiteSegundos: null };
  assert.deepEqual(retoDesdeBorrador(borradorDesdeReto(minijuego, 's1'), 'r2'), minijuego);
});

test('[US-13.2] los números mal escritos los rechaza validarReto con su mensaje', () => {
  const borrador = { ...borradorDesdeReto(CUESTIONARIO, 's1'), segundosPorPregunta: '2,5' };
  assert.throws(() => validarReto(retoDesdeBorrador(borrador, 'r1')), (e) => e instanceof RetoError && e.code === 'SEGUNDOS_INVALIDOS');

  const minijuego = { ...borradorDesdeReto(null, 's1'), tipo: 'MINIJUEGO', puntuacionMinima: '' };
  assert.throws(() => validarReto(retoDesdeBorrador(minijuego, 'r1')), (e) => e instanceof RetoError && e.code === 'PUNTUACION_INVALIDA');

  const sinLimite = { ...minijuego, puntuacionMinima: ' 25 ', limiteSegundos: '  ' };
  assert.deepEqual(retoDesdeBorrador(sinLimite, 'r1'), {
    id: 'r1', standId: 's1', tipo: 'MINIJUEGO', minijuegoId: 'serpentina', puntuacionMinima: 25, limiteSegundos: null,
  });
});

test('[US-13.2] preguntas: de 1 a 10', () => {
  let borrador = borradorDesdeReto(null, 's1');
  assert.equal(quitarPregunta(borrador, 0).preguntas.length, 1);
  for (let i = 0; i < 15; i += 1) borrador = anadirPregunta(borrador);
  assert.equal(borrador.preguntas.length, 10);
  assert.equal(quitarPregunta(borrador, 3).preguntas.length, 9);
});

test('[US-13.2] opciones: de 2 a 4 y la correcta sigue a su opción', () => {
  let pregunta = { enunciado: 'P', opciones: ['a', 'b'], correcta: 1 };
  assert.deepEqual(quitarOpcion(pregunta, 0), pregunta);
  pregunta = anadirOpcion(anadirOpcion(anadirOpcion(pregunta)));
  assert.equal(pregunta.opciones.length, 4);
  pregunta = { ...pregunta, opciones: ['a', 'b', 'c', 'd'], correcta: 3 };
  assert.deepEqual(quitarOpcion(pregunta, 1), { enunciado: 'P', opciones: ['a', 'c', 'd'], correcta: 2 });
  assert.equal(quitarOpcion(pregunta, 3).correcta, 0);
  assert.equal(quitarOpcion({ ...pregunta, correcta: 0 }, 2).correcta, 0);
});
