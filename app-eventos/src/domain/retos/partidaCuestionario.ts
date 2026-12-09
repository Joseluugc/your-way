/**
 * Partida de un cuestionario (Spec 13, US-13.3): preguntas y opciones barajadas al empezar, una
 * respuesta por pregunta y corrección al final. Lógica pura, sin React Native.
 *
 * Tras cada respuesta la partida queda en revisión (Spec 17, US-17.3): la pantalla muestra si se
 * acertó y cuál era la correcta, y no se avanza hasta llamar a `siguiente`.
 */
import { barajarCuestionario, contarAciertos, corregirCuestionario, type Azar } from './correccion.ts';
import type { PreguntaCuestionario, ResultadoIntento, RetoCuestionario } from './reto.ts';

/** Respuesta recién dada, mientras se revisa (Spec 17, US-17.3). */
export interface RevisionRespuesta {
  /** Índice de la pregunta respondida en `preguntas`. */
  indice: number;
  /** Opción elegida, o `null` si se agotó el tiempo (o la opción no existía). */
  opcionElegida: number | null;
  /** Opción correcta de la pregunta. */
  opcionCorrecta: number;
  acierto: boolean;
}

export interface PartidaCuestionario {
  /** Preguntas en el orden de esta partida, con las opciones ya barajadas. */
  preguntas: readonly PreguntaCuestionario[];
  /** Una por pregunta respondida; `null` si se agotó el tiempo. */
  respuestas: readonly (number | null)[];
  /** Respuesta que se está revisando, o `null` si toca responder. */
  revision: RevisionRespuesta | null;
}

export function iniciarPartidaCuestionario(reto: RetoCuestionario, azar: Azar): PartidaCuestionario {
  return { preguntas: barajarCuestionario(reto.preguntas, azar), respuestas: [], revision: null };
}

/** Pregunta que toca responder, o `null` si ya se respondieron todas. */
export function preguntaActual(
  partida: PartidaCuestionario,
): { indice: number; pregunta: PreguntaCuestionario } | null {
  const indice = partida.respuestas.length;
  const pregunta = partida.preguntas[indice];
  return pregunta ? { indice, pregunta } : null;
}

/** Pregunta que se ve en pantalla: la que se está revisando o, si no, la que toca responder. */
export function preguntaEnPantalla(
  partida: PartidaCuestionario,
): { indice: number; pregunta: PreguntaCuestionario } | null {
  if (!partida.revision) return preguntaActual(partida);
  const { indice } = partida.revision;
  const pregunta = partida.preguntas[indice];
  return pregunta ? { indice, pregunta } : null;
}

/**
 * Responde la pregunta actual; `null` = tiempo agotado (cuenta como fallada). La partida pasa a
 * revisión. Mientras se revisa, otra respuesta no cambia nada (p. ej. un doble toque).
 */
export function responder(partida: PartidaCuestionario, opcion: number | null): PartidaCuestionario {
  if (partida.revision) return partida;
  const actual = preguntaActual(partida);
  if (!actual) return partida;
  const valida = opcion !== null && Number.isInteger(opcion) && opcion >= 0 && opcion < actual.pregunta.opciones.length;
  const opcionElegida = valida ? opcion : null;
  return {
    ...partida,
    respuestas: [...partida.respuestas, opcionElegida],
    revision: {
      indice: actual.indice,
      opcionElegida,
      opcionCorrecta: actual.pregunta.correcta,
      acierto: opcionElegida === actual.pregunta.correcta,
    },
  };
}

/** Cierra la revisión y pasa a la pregunta siguiente (o al final). */
export function siguiente(partida: PartidaCuestionario): PartidaCuestionario {
  return partida.revision ? { ...partida, revision: null } : partida;
}

/** `true` si la última pregunta ya está respondida (se revise o no). */
export function ultimaRespondida(partida: PartidaCuestionario): boolean {
  return preguntaActual(partida) === null;
}

/** Todas respondidas y sin revisión pendiente. */
export function cuestionarioTerminado(partida: PartidaCuestionario): boolean {
  return preguntaActual(partida) === null && partida.revision === null;
}

/** Resultado de una partida terminada. */
export function resultadoCuestionario(
  reto: Pick<RetoCuestionario, 'aciertosMinimos'>,
  partida: PartidaCuestionario,
): { resultado: ResultadoIntento; aciertos: number } {
  return {
    resultado: corregirCuestionario({ preguntas: partida.preguntas, aciertosMinimos: reto.aciertosMinimos }, partida.respuestas),
    aciertos: contarAciertos(partida.preguntas, partida.respuestas),
  };
}
