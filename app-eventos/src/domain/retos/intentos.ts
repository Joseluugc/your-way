/**
 * Intentos de un asistente en los retos de un stand (Spec 13, cambiada por la Spec 17).
 *
 * Un stand tiene como mucho un reto de cada tipo. El asistente elige cuál jugar, y su primer
 * intento fija el tipo: el otro queda bloqueado. Los intentos se cuentan por persona, stand y
 * tipo, aunque el reto se edite (`MAX_INTENTOS_POR_TIPO`: 1 el quiz, 3 el juego).
 */
import { MAX_INTENTOS_POR_TIPO, type ResultadoIntento, type RetoStand, type TipoReto } from './reto.ts';

/** Intento ya hecho (o en curso, que cuenta como `ABANDONADO`) con el tipo de su reto. */
export interface IntentoDelAsistente {
  tipo: TipoReto;
  resultado: ResultadoIntento;
}

/** Reto que el asistente aún puede jugar. */
export interface OpcionReto {
  reto: RetoStand;
  /** Número del próximo intento («Intento N de M»). */
  intento: number;
  maxIntentos: number;
  /** Siempre mayor que 0. */
  intentosRestantes: number;
}

export type EstadoRetosAsistente =
  /** No hay reto que jugar (el stand no tiene, o se quitó el del tipo elegido): se sella directamente. */
  | { kind: 'SIN_RETO' }
  /** Ya lo superó: se sella (no debería pasar sin sello, `completarReto` guarda ambos a la vez). */
  | { kind: 'SUPERADO' }
  /** Gastó los intentos del tipo elegido: no hay sello. */
  | { kind: 'AGOTADO'; tipo: TipoReto; maxIntentos: number }
  /** Puede jugar. `tipoBloqueado`: tipo fijado por su primer intento, o `null` si aún puede elegir. */
  | { kind: 'PENDIENTE'; tipoBloqueado: TipoReto | null; opciones: OpcionReto[] };

/** Orden estable de las opciones: primero el quiz, después el juego. */
const ORDEN_TIPO: Readonly<Record<TipoReto, number>> = { CUESTIONARIO: 0, MINIJUEGO: 1 };

/**
 * Estado de los retos de un stand para un asistente. `retos`: retos activos del stand (como
 * mucho uno por tipo). `intentos`: los del asistente en el stand, del más antiguo al más reciente.
 */
export function estadoRetosDelAsistente(
  retos: readonly RetoStand[],
  intentos: readonly IntentoDelAsistente[],
): EstadoRetosAsistente {
  if (intentos.some((intento) => intento.resultado === 'SUPERADO')) return { kind: 'SUPERADO' };

  const tipoBloqueado = intentos[0]?.tipo ?? null;
  const jugables = [...retos]
    .filter((reto) => tipoBloqueado === null || reto.tipo === tipoBloqueado)
    .sort((a, b) => ORDEN_TIPO[a.tipo] - ORDEN_TIPO[b.tipo]);
  if (jugables.length === 0) return { kind: 'SIN_RETO' };

  const opciones = jugables.flatMap((reto): OpcionReto[] => {
    const usados = intentos.filter((intento) => intento.tipo === reto.tipo).length;
    const maxIntentos = MAX_INTENTOS_POR_TIPO[reto.tipo];
    const intentosRestantes = Math.max(0, maxIntentos - usados);
    return intentosRestantes > 0 ? [{ reto, intento: usados + 1, maxIntentos, intentosRestantes }] : [];
  });
  if (opciones.length > 0) return { kind: 'PENDIENTE', tipoBloqueado, opciones };

  // Solo se llega aquí con un tipo bloqueado: sin él, cada reto tendría todos sus intentos.
  const tipo = tipoBloqueado ?? jugables[0].tipo;
  return { kind: 'AGOTADO', tipo, maxIntentos: MAX_INTENTOS_POR_TIPO[tipo] };
}

/** Intentos que le quedan en el reto de `tipo` tras sus intentos (0 si superó o está bloqueado). */
export function intentosRestantesDeTipo(tipo: TipoReto, intentos: readonly IntentoDelAsistente[]): number {
  if (intentos.some((intento) => intento.resultado === 'SUPERADO')) return 0;
  const tipoBloqueado = intentos[0]?.tipo ?? null;
  if (tipoBloqueado !== null && tipoBloqueado !== tipo) return 0;
  const usados = intentos.filter((intento) => intento.tipo === tipo).length;
  return Math.max(0, MAX_INTENTOS_POR_TIPO[tipo] - usados);
}
