/**
 * Intentos de un asistente en el reto de un stand (Spec 13).
 * Se cuentan por persona y stand, aunque el reto se edite o cambie de tipo.
 */
import { MAX_INTENTOS_RETO, type ResultadoIntento } from './reto.ts';

export interface EstadoRetoAsistente {
  superado: boolean;
  /** 0 si ya lo superó o si gastó los `MAX_INTENTOS_RETO`. */
  intentosRestantes: number;
}

/**
 * Estado del reto para un asistente a partir de sus intentos en el stand. Un intento en curso
 * cuenta como `ABANDONADO`: ya está gastado.
 */
export function estadoRetoDelAsistente(intentos: readonly ResultadoIntento[]): EstadoRetoAsistente {
  const superado = intentos.includes('SUPERADO');
  if (superado) return { superado, intentosRestantes: 0 };
  return { superado, intentosRestantes: Math.max(0, MAX_INTENTOS_RETO - intentos.length) };
}

/** Número del próximo intento («Intento N de 3»), o `null` si no quedan. */
export function numeroDelProximoIntento(intentos: readonly ResultadoIntento[]): number | null {
  const estado = estadoRetoDelAsistente(intentos);
  if (estado.superado || estado.intentosRestantes === 0) return null;
  return intentos.length + 1;
}
