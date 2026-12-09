import type {
  EventRating,
  RatingsRemotePort,
  RemoteStandRankingRow,
  RemoteUserStamp,
  UploadResult,
} from '../domain/gamification/ports';
import type {
  PassportStamp,
  StandRating,
  UserAchievement,
  UUID,
} from '../domain/gamification/types';
import type { RetoIntento } from '../domain/retos/sincronizacion';
import { supabase } from '../lib/supabase';

/**
 * Adaptador Supabase de la gamificación: sellos (Spec 12), valoraciones (Spec 14a, US-14a.2 y
 * US-14a.3), intentos de reto (Spec 13) y logros conseguidos (Spec 12).
 *
 * Subida: `upsert(…, { onConflict: <clave natural>, ignoreDuplicates: true })`, que equivale a
 * `INSERT … ON CONFLICT DO NOTHING`: repetirla tras un fallo no duplica nada. Nunca envía
 * `synced`, y en `stand_ratings` tampoco `evento_id` (lo fija un trigger desde el estand).
 * Si un lote falla, se reintenta fila a fila para clasificar cada error:
 * - sin error o 23505 (ya existía): confirmada;
 * - 42501 (RLS) o 23514 (CHECK): descartada, porque fallaría siempre;
 * - 23503 (FK) u otro código: sigue pendiente para el siguiente intento;
 * - sin código (error de red): se lanza y las filas que falten siguen pendientes.
 */

const LOTE = 500;
const PAGINA = 1000;
const DESCARTABLES = new Set(['42501', '23514']);

/** Error de PostgREST: `code` es el SQLSTATE de Postgres (vacío si falló la red). */
interface ErrorRemoto {
  code?: string;
  message: string;
}

type Tabla = 'user_stamps' | 'stand_ratings' | 'event_ratings' | 'reto_intentos' | 'user_achievements';

async function upsertIgnorandoDuplicados(
  tabla: Tabla,
  onConflict: string,
  filas: Record<string, unknown>[],
): Promise<ErrorRemoto | null> {
  const { error } = await supabase.from(tabla).upsert(filas, { onConflict, ignoreDuplicates: true });
  return error;
}

function esErrorDeRed(error: ErrorRemoto): boolean {
  return !error.code;
}

async function subir<T extends { id: UUID }>(
  tabla: Tabla,
  onConflict: string,
  filas: readonly T[],
  aPayload: (fila: T) => Record<string, unknown>,
): Promise<UploadResult> {
  const resultado: UploadResult = { confirmed: [], discarded: [] };

  for (let inicio = 0; inicio < filas.length; inicio += LOTE) {
    const lote = filas.slice(inicio, inicio + LOTE);
    const error = await upsertIgnorandoDuplicados(tabla, onConflict, lote.map(aPayload));
    if (!error) {
      resultado.confirmed.push(...lote.map((fila) => fila.id));
      continue;
    }
    if (esErrorDeRed(error)) throw error;

    // Postgres rechaza el lote entero por una sola fila: se reintenta de una en una.
    for (const fila of lote) {
      const errorFila = await upsertIgnorandoDuplicados(tabla, onConflict, [aPayload(fila)]);
      if (!errorFila || errorFila.code === '23505') {
        resultado.confirmed.push(fila.id);
      } else if (esErrorDeRed(errorFila)) {
        throw errorFila;
      } else if (DESCARTABLES.has(errorFila.code ?? '')) {
        resultado.discarded.push({ id: fila.id, code: errorFila.code ?? '' });
      }
      // 23503 u otro código: la fila sigue pendiente.
    }
  }
  return resultado;
}

/**
 * Sello (Spec 12). `evento_id` lo corrige un trigger a partir del estand; se envía porque es
 * `NOT NULL`.
 */
const aPayloadSello = (fila: PassportStamp) => ({
  id: fila.id,
  user_id: fila.user_id,
  stand_id: fila.stand_id,
  evento_id: fila.evento_id,
  scanned_at: fila.scanned_at,
  zone_level_at_scan: fila.zone_level_at_scan,
  applied_multiplier: fila.applied_multiplier,
  trivia_result: fila.trivia_result,
  trivia_answered_at: fila.trivia_answered_at,
});

const aPayloadStand = (fila: StandRating) => ({
  id: fila.id,
  user_id: fila.user_id,
  stand_id: fila.stand_id,
  stars: fila.stars,
  created_at: fila.created_at,
});

const aPayloadEvento = (fila: EventRating) => ({
  id: fila.id,
  evento_id: fila.evento_id,
  user_id: fila.user_id,
  stars: fila.stars,
  comment: fila.comment,
  created_at: fila.created_at,
});

/**
 * Intento de reto (Spec 13). `stand_id` y `evento_id` los corrige un trigger a partir del reto;
 * se envían porque son `NOT NULL`. Nunca `en_curso` ni `synced`.
 */
const aPayloadIntento = (fila: RetoIntento) => ({
  id: fila.id,
  reto_id: fila.reto_id,
  stand_id: fila.stand_id,
  evento_id: fila.evento_id,
  user_id: fila.user_id,
  resultado: fila.resultado,
  aciertos: fila.aciertos,
  puntuacion: fila.puntuacion,
  created_at: fila.created_at,
});

/**
 * Logro conseguido (Spec 12). En los configurables, `evento_id` lo corrige un trigger a partir
 * del logro; se envía porque es `NOT NULL`.
 */
const aPayloadLogro = (fila: UserAchievement) => ({
  id: fila.id,
  user_id: fila.user_id,
  evento_id: fila.evento_id,
  code: fila.code,
  achievement_id: fila.achievement_id,
  unlocked_at: fila.unlocked_at,
});

/** `numeric` llega como número o como texto según la versión de PostgREST. */
function aNumero(valor: unknown): number {
  return typeof valor === 'number' ? valor : Number(valor);
}

function aFilaRanking(fila: Record<string, unknown>): RemoteStandRankingRow {
  return {
    evento_id: String(fila.evento_id),
    stand_id: String(fila.stand_id),
    bayesian_score: aNumero(fila.bayesian_score),
    average_stars: fila.average_stars === null ? null : aNumero(fila.average_stars),
    rating_count: aNumero(fila.rating_count),
    stamp_count: aNumero(fila.stamp_count),
  };
}

export const supabaseRatingsRemote: RatingsRemotePort = {
  // Un sello del mismo estand subido con otro id (reinstalación) se ignora por la clave natural.
  uploadUserStamps: (rows) => subir('user_stamps', 'user_id,stand_id', rows, aPayloadSello),

  uploadStandRatings: (rows) => subir('stand_ratings', 'user_id,stand_id', rows, aPayloadStand),

  uploadEventRatings: (rows) => subir('event_ratings', 'evento_id,user_id', rows, aPayloadEvento),

  // Sin UPDATE en remoto: ON CONFLICT (id) DO NOTHING. Si la tabla aún no existe (0013 sin
  // aplicar), el error no es de red ni descartable: los intentos siguen pendientes.
  uploadRetoIntentos: (rows) => subir('reto_intentos', 'id', rows, aPayloadIntento),

  // ON CONFLICT (id) DO NOTHING. El mismo logro subido por otro móvil (otro id) choca con el
  // índice único (user_id, achievement_id): 23505, que `subir` cuenta como confirmado.
  uploadUserAchievements: (rows) => subir('user_achievements', 'id', rows, aPayloadLogro),

  async downloadUserAchievements(userId, eventoId) {
    const filas: UserAchievement[] = [];
    for (let desde = 0; ; desde += PAGINA) {
      const { data, error } = await supabase
        .from('user_achievements')
        .select('id, user_id, evento_id, code, achievement_id, unlocked_at')
        .eq('user_id', userId)
        .eq('evento_id', eventoId)
        .not('achievement_id', 'is', null)
        .order('id', { ascending: true })
        .range(desde, desde + PAGINA - 1);
      if (error) throw error;
      const pagina = (data ?? []) as UserAchievement[];
      filas.push(...pagina);
      if (pagina.length < PAGINA) return filas;
    }
  },

  async downloadUserStamps(userId, eventoId) {
    const filas: RemoteUserStamp[] = [];
    for (let desde = 0; ; desde += PAGINA) {
      const { data, error } = await supabase
        .from('user_stamps')
        .select('id, user_id, stand_id, evento_id, scanned_at')
        .eq('user_id', userId)
        .eq('evento_id', eventoId)
        .order('id', { ascending: true })
        .range(desde, desde + PAGINA - 1);
      if (error) throw error;
      const pagina = (data ?? []) as RemoteUserStamp[];
      filas.push(...pagina);
      if (pagina.length < PAGINA) return filas;
    }
  },

  async downloadStandRanking(eventoId) {
    const { data, error } = await supabase.rpc('ranking_stands', { p_evento_id: eventoId });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('ranking_stands no devolvió una lista.');
    return data.map((fila: Record<string, unknown>) => aFilaRanking(fila));
  },

  async downloadEventRatings(eventoId) {
    const filas: EventRating[] = [];
    for (let desde = 0; ; desde += PAGINA) {
      const { data, error } = await supabase
        .from('event_ratings')
        .select('id, evento_id, user_id, stars, comment, created_at')
        .eq('evento_id', eventoId)
        .order('id', { ascending: true })
        .range(desde, desde + PAGINA - 1);
      if (error) throw error;
      const pagina = (data ?? []) as EventRating[];
      filas.push(...pagina);
      if (pagina.length < PAGINA) return filas;
    }
  },
};
