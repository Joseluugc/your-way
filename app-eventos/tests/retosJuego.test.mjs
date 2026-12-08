import assert from 'node:assert/strict';
import test from 'node:test';
import {
  barajarCuestionario,
  contarAciertos,
  corregirCuestionario,
  corregirMinijuego,
} from '../src/domain/retos/correccion.ts';
import { estadoRetosDelAsistente, intentosRestantesDeTipo } from '../src/domain/retos/intentos.ts';

const preguntas = [
  { enunciado: 'P1', opciones: ['a', 'b', 'c'], correcta: 0 },
  { enunciado: 'P2', opciones: ['d', 'e'], correcta: 1 },
  { enunciado: 'P3', opciones: ['f', 'g', 'h', 'i'], correcta: 3 },
];

/** Secuencia fija de valores en [0, 1) que se repite. */
function azarFijo(valores) {
  let i = 0;
  return () => valores[i++ % valores.length];
}

const textoCorrecto = (p) => p.opciones[p.correcta];

test('barajar mantiene preguntas, opciones y la opción correcta [US-13.3]', () => {
  const barajadas = barajarCuestionario(preguntas, azarFijo([0.1, 0.7, 0.3, 0.9, 0.5]));
  assert.equal(barajadas.length, preguntas.length);
  for (const original of preguntas) {
    const copia = barajadas.find((p) => p.enunciado === original.enunciado);
    assert.ok(copia, original.enunciado);
    assert.deepEqual([...copia.opciones].sort(), [...original.opciones].sort());
    assert.equal(textoCorrecto(copia), textoCorrecto(original));
  }
});

test('barajar es determinista con el mismo azar y no muta la entrada [US-13.3]', () => {
  const copia = structuredClone(preguntas);
  const a = barajarCuestionario(preguntas, azarFijo([0.2, 0.8, 0.4]));
  const b = barajarCuestionario(preguntas, azarFijo([0.2, 0.8, 0.4]));
  assert.deepEqual(a, b);
  assert.deepEqual(preguntas, copia);
});

test('con otro azar cambia el orden [US-13.3]', () => {
  const a = barajarCuestionario(preguntas, azarFijo([0]));
  const b = barajarCuestionario(preguntas, azarFijo([0.99]));
  assert.notDeepEqual(
    a.map((p) => p.enunciado),
    b.map((p) => p.enunciado),
  );
});

test('barajar tolera valores de azar fuera de rango [US-13.3]', () => {
  for (const valor of [1, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const barajadas = barajarCuestionario(preguntas, () => valor);
    assert.equal(barajadas.length, 3);
    for (const p of barajadas) assert.ok(p.correcta >= 0 && p.correcta < p.opciones.length);
  }
});

test('contarAciertos: null (tiempo agotado) cuenta como fallada [US-13.3]', () => {
  assert.equal(contarAciertos(preguntas, [0, 1, 3]), 3);
  assert.equal(contarAciertos(preguntas, [0, null, 3]), 2);
  assert.equal(contarAciertos(preguntas, [null, null, null]), 0);
  assert.throws(() => contarAciertos(preguntas, [0, 1]), RangeError);
});

test('el cuestionario se supera con al menos aciertosMinimos [US-13.3]', () => {
  const reto = { preguntas, aciertosMinimos: 2 };
  assert.equal(corregirCuestionario(reto, [0, 1, 0]), 'SUPERADO');
  assert.equal(corregirCuestionario(reto, [0, 1, 3]), 'SUPERADO');
  assert.equal(corregirCuestionario(reto, [0, 0, 0]), 'FALLADO');
});

test('el minijuego se supera con finalScore >= puntuacionMinima [US-13.3]', () => {
  const reto = { puntuacionMinima: 50 };
  assert.equal(corregirMinijuego(reto, 50), 'SUPERADO');
  assert.equal(corregirMinijuego(reto, 120), 'SUPERADO');
  assert.equal(corregirMinijuego(reto, 49), 'FALLADO');
  assert.equal(corregirMinijuego(reto, 0), 'FALLADO');
});

const QUIZ = { id: 'q', standId: 's', tipo: 'CUESTIONARIO', preguntas, aciertosMinimos: 1, segundosPorPregunta: null };
const JUEGO = { id: 'j', standId: 's', tipo: 'MINIJUEGO', minijuegoId: 'caida', puntuacionMinima: 10, limiteSegundos: null };
const intento = (tipo, resultado) => ({ tipo, resultado });
const resumen = (estado) =>
  estado.kind === 'PENDIENTE'
    ? { ...estado, opciones: estado.opciones.map((o) => [o.reto.tipo, o.intento, o.maxIntentos, o.intentosRestantes]) }
    : estado;

test('[US-17.2] sin intentos se elige entre quiz (1 intento) y juego (3), quiz primero', () => {
  assert.deepEqual(resumen(estadoRetosDelAsistente([JUEGO, QUIZ], [])), {
    kind: 'PENDIENTE',
    tipoBloqueado: null,
    opciones: [['CUESTIONARIO', 1, 1, 1], ['MINIJUEGO', 1, 3, 3]],
  });
  assert.deepEqual(estadoRetosDelAsistente([], []), { kind: 'SIN_RETO' });
});

test('[US-17.2] el primer intento fija el tipo y bloquea el otro', () => {
  assert.deepEqual(resumen(estadoRetosDelAsistente([QUIZ, JUEGO], [intento('MINIJUEGO', 'FALLADO')])), {
    kind: 'PENDIENTE',
    tipoBloqueado: 'MINIJUEGO',
    opciones: [['MINIJUEGO', 2, 3, 2]],
  });
  assert.deepEqual(estadoRetosDelAsistente([QUIZ, JUEGO], [intento('CUESTIONARIO', 'ABANDONADO')]), {
    kind: 'AGOTADO',
    tipo: 'CUESTIONARIO',
    maxIntentos: 1,
  });
  assert.equal(intentosRestantesDeTipo('CUESTIONARIO', [intento('MINIJUEGO', 'FALLADO')]), 0);
  assert.equal(intentosRestantesDeTipo('MINIJUEGO', [intento('MINIJUEGO', 'FALLADO')]), 2);
});

test('[US-13.4] fallar y abandonar gastan intentos; con 3 se agota el juego', () => {
  const tres = ['FALLADO', 'ABANDONADO', 'FALLADO'].map((r) => intento('MINIJUEGO', r));
  assert.deepEqual(estadoRetosDelAsistente([JUEGO], tres), { kind: 'AGOTADO', tipo: 'MINIJUEGO', maxIntentos: 3 });
  assert.equal(intentosRestantesDeTipo('MINIJUEGO', tres), 0);
});

test('[US-17.2] sin reto del tipo elegido se sella directamente', () => {
  assert.deepEqual(estadoRetosDelAsistente([QUIZ], [intento('MINIJUEGO', 'FALLADO')]), { kind: 'SIN_RETO' });
});

test('un intento superado cierra los retos [US-13.3]', () => {
  assert.deepEqual(
    estadoRetosDelAsistente([QUIZ, JUEGO], [intento('MINIJUEGO', 'FALLADO'), intento('MINIJUEGO', 'SUPERADO')]),
    { kind: 'SUPERADO' },
  );
  assert.equal(intentosRestantesDeTipo('MINIJUEGO', [intento('MINIJUEGO', 'SUPERADO')]), 0);
});
