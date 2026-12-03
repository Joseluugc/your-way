/**
 * Cálculo del pasaporte de un asistente en un evento (Spec 10, US-10.1).
 * Sin imports de React Native ni Expo: se testea con Node (`tests/gamificationPassport.test.mjs`).
 * Solo calcula cuántas tiradas de ruleta ha ganado (Spec 04, US-04.3); no gira la ruleta.
 */
import { progresoDesdeConteo, type ProgresoPasaporte } from './passportView.ts';
import type { GamificationStand } from './ports.ts';
import {
  DEFAULT_SPIN_EVERY_N_STAMPS,
  type PassportStamp,
  type StandRating,
  type UUID,
} from './types.ts';

export interface PassportInput {
  eventoId: UUID;
  /** Estands del evento; se ignoran los de otro evento. */
  stands: readonly GamificationStand[];
  /** Sellos del asistente. */
  stamps: readonly PassportStamp[];
  /** Valoraciones del asistente. */
  ratings: readonly StandRating[];
  /** Entero ≥ 1; por defecto `DEFAULT_SPIN_EVERY_N_STAMPS` (3). */
  spinEveryN?: number;
}

export interface PassportSummary {
  /** Con sello, en el orden de `stands`. */
  sellados: GamificationStand[];
  /** Sin sello. */
  pendientes: GamificationStand[];
  /** Sellados sin valoración. */
  sinValorar: GamificationStand[];
  progreso: ProgresoPasaporte;
  /** `Math.floor(conseguidos / spinEveryN)`. */
  recompensasGanadas: number;
  /** `recompensasGanadas > 0`. */
  recompensaDesbloqueada: boolean;
}

export function computePassport(input: PassportInput): PassportSummary {
  const spinEveryN = input.spinEveryN ?? DEFAULT_SPIN_EVERY_N_STAMPS;
  if (!Number.isInteger(spinEveryN) || spinEveryN < 1) {
    throw new RangeError(`spinEveryN debe ser un entero ≥ 1 (recibido: ${spinEveryN}).`);
  }

  const standsEvento = input.stands.filter(
    (stand) => stand.evento_id === input.eventoId && stand.deleted_at == null,
  );
  // Con un Set, un sello duplicado del mismo estand cuenta una vez. Los sellos y las
  // valoraciones de estands de otro evento no casan con `standsEvento` y se ignoran.
  const standsSellados = new Set(input.stamps.map((stamp) => stamp.stand_id));
  const standsValorados = new Set(input.ratings.map((rating) => rating.stand_id));

  const sellados = standsEvento.filter((stand) => standsSellados.has(stand.id));
  const pendientes = standsEvento.filter((stand) => !standsSellados.has(stand.id));
  const sinValorar = sellados.filter((stand) => !standsValorados.has(stand.id));

  const recompensasGanadas = Math.floor(sellados.length / spinEveryN);

  return {
    sellados,
    pendientes,
    sinValorar,
    progreso: progresoDesdeConteo(sellados.length, standsEvento.length),
    recompensasGanadas,
    recompensaDesbloqueada: recompensasGanadas > 0,
  };
}
