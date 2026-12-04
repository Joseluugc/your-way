/**
 * Partida de un cuestionario (Spec 13, US-13.3): preguntas y opciones barajadas al empezar, una
 * respuesta por pregunta y corrección al final. Lógica pura, sin React Native.
 */
import { barajarCuestionario, contarAciertos, corregirCuestionario, type Azar } from './correccion.ts';
import type { PreguntaCuestionario, ResultadoIntento, RetoCuestionario } from './reto.ts';

export interface PartidaCuestionario {
  /** Preguntas en el orden de esta partida, con las opciones ya barajadas. */
  preguntas: readonly PreguntaCuestionario[];
  /** Una por pregunta respondida; `null` si se agotó el tiempo. */
  respuestas: readonly (number | null)[];
}

export function iniciarPartidaCuestionario(reto: RetoCuestionario, azar: Azar): PartidaCuestionario {
  return { preguntas: barajarCuestionario(reto.preguntas, azar), respuestas: [] };
}

/** Pregunta que toca responder, o `null` si ya se respondieron todas. */
export function preguntaActual(
  partida: PartidaCuestionario,
): { indice: number; pregunta: PreguntaCuestionario } | null {
  const indice = partida.respuestas.length;
  const pregunta = partida.preguntas[indice];
  return pregunta ? { indice, pregunta } : null;
}

/** Responde la pregunta actual; `null` = tiempo agotado (cuenta como fallada). */
export function responder(partida: PartidaCuestionario, opcion: number | null): PartidaCuestionario {
  const actual = preguntaActual(partida);
  if (!actual) return partida;
  const valida = opcion !== null && Number.isInteger(opcion) && opcion >= 0 && opcion < actual.pregunta.opciones.length;
  return { ...partida, respuestas: [...partida.respuestas, valida ? opcion : null] };
}

export function cuestionarioTerminado(partida: PartidaCuestionario): boolean {
  return preguntaActual(partida) === null;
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
