/**
 * Barajado y corrección de los retos (Spec 13). El móvil decide si se supera, sin red.
 */
import type { PreguntaCuestionario, ResultadoIntento, RetoCuestionario, RetoMinijuego } from './reto.ts';

/** Generador en `[0, 1)`, como `Math.random`. Se inyecta para que los tests sean deterministas. */
export type Azar = () => number;

function indiceAleatorio(azar: Azar, hasta: number): number {
  const valor = azar();
  const acotado = Number.isFinite(valor) ? Math.min(Math.max(valor, 0), 1 - Number.EPSILON) : 0;
  return Math.floor(acotado * hasta);
}

/** Fisher–Yates sobre una copia. */
function barajar<T>(elementos: readonly T[], azar: Azar): T[] {
  const copia = [...elementos];
  for (let i = copia.length - 1; i > 0; i -= 1) {
    const j = indiceAleatorio(azar, i + 1);
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

function barajarOpciones(pregunta: PreguntaCuestionario, azar: Azar): PreguntaCuestionario {
  const orden = barajar(
    pregunta.opciones.map((_, indice) => indice),
    azar,
  );
  return {
    enunciado: pregunta.enunciado,
    opciones: orden.map((indice) => pregunta.opciones[indice]),
    correcta: orden.indexOf(pregunta.correcta),
  };
}

/** Baraja las preguntas y las opciones de cada una; `correcta` sigue apuntando a la misma opción. */
export function barajarCuestionario(
  preguntas: readonly PreguntaCuestionario[],
  azar: Azar,
): PreguntaCuestionario[] {
  return barajar(preguntas, azar).map((pregunta) => barajarOpciones(pregunta, azar));
}

/**
 * Aciertos de unas respuestas. `respuestas[i]` es el índice elegido en `preguntas[i]`, o `null`
 * si no respondió (por ejemplo, se agotó el tiempo): cuenta como fallada.
 */
export function contarAciertos(
  preguntas: readonly PreguntaCuestionario[],
  respuestas: readonly (number | null)[],
): number {
  if (respuestas.length !== preguntas.length) {
    throw new RangeError('Debe haber una respuesta (o null) por pregunta.');
  }
  return preguntas.reduce(
    (aciertos, pregunta, indice) => (respuestas[indice] === pregunta.correcta ? aciertos + 1 : aciertos),
    0,
  );
}

/**
 * `SUPERADO` si los aciertos llegan a `aciertosMinimos`. Las respuestas se corrigen contra las
 * preguntas del reto recibido: con el cuestionario barajado, pasar las preguntas barajadas.
 */
export function corregirCuestionario(
  reto: Pick<RetoCuestionario, 'preguntas' | 'aciertosMinimos'>,
  respuestas: readonly (number | null)[],
): ResultadoIntento {
  return contarAciertos(reto.preguntas, respuestas) >= reto.aciertosMinimos ? 'SUPERADO' : 'FALLADO';
}

/** `SUPERADO` si `finalScore >= puntuacionMinima`. */
export function corregirMinijuego(
  reto: Pick<RetoMinijuego, 'puntuacionMinima'>,
  finalScore: number,
): ResultadoIntento {
  return finalScore >= reto.puntuacionMinima ? 'SUPERADO' : 'FALLADO';
}
