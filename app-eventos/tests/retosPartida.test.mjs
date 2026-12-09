import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cuestionarioTerminado,
  iniciarPartidaCuestionario,
  preguntaActual,
  preguntaEnPantalla,
  responder,
  resultadoCuestionario,
  siguiente,
  ultimaRespondida,
} from '../src/domain/retos/partidaCuestionario.ts';

const RETO = {
  id: 'r',
  standId: 's',
  tipo: 'CUESTIONARIO',
  preguntas: [
    { enunciado: 'P1', opciones: ['a', 'b'], correcta: 1 },
    { enunciado: 'P2', opciones: ['c', 'd', 'e'], correcta: 2 },
  ],
  aciertosMinimos: 2,
  segundosPorPregunta: 10,
};

// Con azar = 0.999… Fisher–Yates deja el orden original.
const sinBarajar = () => 0.9999;

test('[US-13.3] se responde pregunta a pregunta y se corrige al final', () => {
  let partida = iniciarPartidaCuestionario(RETO, sinBarajar);
  assert.deepEqual(preguntaActual(partida), { indice: 0, pregunta: RETO.preguntas[0] });
  partida = siguiente(responder(partida, 1));
  assert.equal(preguntaActual(partida).indice, 1);
  assert.equal(cuestionarioTerminado(partida), false);
  partida = responder(partida, 2);
  assert.equal(ultimaRespondida(partida), true);
  assert.equal(cuestionarioTerminado(partida), false); // falta cerrar la revisión
  partida = siguiente(partida);
  assert.equal(cuestionarioTerminado(partida), true);
  assert.equal(preguntaActual(partida), null);
  assert.deepEqual(resultadoCuestionario(RETO, partida), { resultado: 'SUPERADO', aciertos: 2 });
  // Responder con la partida terminada no cambia nada.
  assert.deepEqual(responder(partida, 0), partida);
});

test('[US-13.3] el tiempo agotado o una opción inexistente cuentan como falladas', () => {
  let partida = iniciarPartidaCuestionario(RETO, sinBarajar);
  partida = siguiente(responder(partida, null));
  partida = siguiente(responder(partida, 7));
  assert.deepEqual(partida.respuestas, [null, null]);
  assert.deepEqual(resultadoCuestionario(RETO, partida), { resultado: 'FALLADO', aciertos: 0 });
});

test('[US-13.3] la corrección usa el orden barajado de la partida', () => {
  const partida = iniciarPartidaCuestionario(RETO, () => 0);
  const correctas = partida.preguntas.map((p) => p.correcta);
  let jugada = partida;
  for (const correcta of correctas) jugada = siguiente(responder(jugada, correcta));
  assert.deepEqual(resultadoCuestionario(RETO, jugada), { resultado: 'SUPERADO', aciertos: 2 });
});

test('[US-17.3] tras responder, la partida queda en revisión con la correcta y no avanza', () => {
  let partida = iniciarPartidaCuestionario(RETO, sinBarajar);
  partida = responder(partida, 0);
  assert.deepEqual(partida.revision, { indice: 0, opcionElegida: 0, opcionCorrecta: 1, acierto: false });
  // En pantalla sigue la pregunta revisada; un segundo toque no cambia nada.
  assert.equal(preguntaEnPantalla(partida).indice, 0);
  assert.deepEqual(responder(partida, 1), partida);

  partida = siguiente(partida);
  assert.equal(partida.revision, null);
  assert.equal(preguntaEnPantalla(partida).indice, 1);
  partida = responder(partida, 2);
  assert.deepEqual(partida.revision, { indice: 1, opcionElegida: 2, opcionCorrecta: 2, acierto: true });
});

test('[US-17.3] el tiempo agotado se revisa como fallo sin opción elegida', () => {
  const partida = responder(iniciarPartidaCuestionario(RETO, sinBarajar), null);
  assert.deepEqual(partida.revision, { indice: 0, opcionElegida: null, opcionCorrecta: 1, acierto: false });
});
