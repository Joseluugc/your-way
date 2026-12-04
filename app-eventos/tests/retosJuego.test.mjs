import assert from 'node:assert/strict';
import test from 'node:test';
import {
  barajarCuestionario,
  contarAciertos,
  corregirCuestionario,
  corregirMinijuego,
} from '../src/domain/retos/correccion.ts';
import { estadoRetoDelAsistente, numeroDelProximoIntento } from '../src/domain/retos/intentos.ts';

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

test('sin intentos quedan 3 [US-13.4]', () => {
  assert.deepEqual(estadoRetoDelAsistente([]), { superado: false, intentosRestantes: 3 });
  assert.equal(numeroDelProximoIntento([]), 1);
});

test('fallar y abandonar gastan intentos [US-13.4]', () => {
  assert.deepEqual(estadoRetoDelAsistente(['FALLADO']), { superado: false, intentosRestantes: 2 });
  assert.deepEqual(estadoRetoDelAsistente(['FALLADO', 'ABANDONADO']), { superado: false, intentosRestantes: 1 });
  assert.equal(numeroDelProximoIntento(['FALLADO', 'ABANDONADO']), 3);
});

test('tras 3 intentos sin superarlo no quedan intentos [US-13.4]', () => {
  const intentos = ['FALLADO', 'ABANDONADO', 'FALLADO'];
  assert.deepEqual(estadoRetoDelAsistente(intentos), { superado: false, intentosRestantes: 0 });
  assert.equal(numeroDelProximoIntento(intentos), null);
  assert.deepEqual(estadoRetoDelAsistente([...intentos, 'FALLADO']), { superado: false, intentosRestantes: 0 });
});

test('un intento superado cierra el reto [US-13.3]', () => {
  assert.deepEqual(estadoRetoDelAsistente(['FALLADO', 'SUPERADO']), { superado: true, intentosRestantes: 0 });
  assert.equal(numeroDelProximoIntento(['SUPERADO']), null);
});
