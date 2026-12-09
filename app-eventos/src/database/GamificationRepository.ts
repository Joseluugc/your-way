import type { SQLiteDatabase } from 'expo-sqlite';
import { ESTAND_FUERA_DE_SALA_VIP } from './sqlLogrosVip.ts';
import { enTransaccion } from './transaccion.ts';
import type {
  EventRating,
  GamificationEvento,
  GamificationRepositoryPort,
  GamificationStand,
  RemoteStandRankingRow,
  RemoteUserStamp,
  SyncableGamificationTable,
} from '../domain/gamification/ports.ts';
import type { EventAchievement, OrigenLogro } from '../domain/gamification/logrosEvento.ts';
import {
  DEFAULT_ROULETTE_WEIGHTS,
  DEFAULT_SPIN_EVERY_N_STAMPS,
  ROULETTE_REWARDS,
  defaultGamificationConfig,
  type AchievementCode,
  type AttendeeFaction,
  type GamificationConfig,
  type PassportStamp,
  type PendingStandRating,
  type RouletteReward,
  type RouletteSpin,
  type RouletteWeights,
  type SpinStatus,
  type StandRating,
  type TriviaResult,
  type UserAchievement,
  type UUID,
  type XpSource,
  type XpTransaction,
  type IsoDateTime,
} from '../domain/gamification/types.ts';
import type { RetoIntento } from '../domain/retos/sincronizacion.ts';
import { RatingRepository } from './RatingRepository.ts';

/** Máximo de ids por `UPDATE … IN (…)`, por debajo del límite de variables de SQLite. */
const MARK_SYNCED_CHUNK = 500;

const SYNCABLE_TABLES: ReadonlySet<SyncableGamificationTable> = new Set<SyncableGamificationTable>([
  'attendee_factions',
  'user_stamps',
  'stand_ratings',
  'user_achievements',
  'roulette_spins',
  'xp_transactions',
  'event_ratings',
  'reto_intentos',
]);

// Los CHECK de la migración nº 4 garantizan los dominios de las columnas de texto,
// así que las filas se tipan directamente con sus uniones literales.
interface StampRow {
  id: string;
  user_id: string;
  stand_id: string;
  evento_id: string;
  scanned_at: string;
  zone_level_at_scan: string | null;
  applied_multiplier: number;
  trivia_result: TriviaResult;
  trivia_answered_at: string | null;
}

interface XpRow {
  id: string;
  user_id: string;
  faction_id: string | null;
  evento_id: string;
  source_type: XpSource;
  reference_id: string;
  base_xp: number;
  multiplier: number;
  final_xp: number;
  created_at: string;
}

interface AchievementRow {
  id: string;
  user_id: string;
  evento_id: string;
  code: AchievementCode | null;
  achievement_id: string | null;
  unlocked_at: string;
}

/** El CHECK `(code IS NULL) <> (achievement_id IS NULL)` garantiza que uno de los dos existe. */
function toUserAchievement(row: AchievementRow): UserAchievement {
  const base = { id: row.id, user_id: row.user_id, evento_id: row.evento_id, unlocked_at: row.unlocked_at };
  if (row.code !== null) return { ...base, code: row.code, achievement_id: null };
  if (row.achievement_id !== null) return { ...base, code: null, achievement_id: row.achievement_id };
  throw new Error(`Logro ${row.id} sin code ni achievement_id.`);
}

interface SpinRow {
  id: string;
  user_id: string;
  evento_id: string;
  trigger_stamp_count: number;
  status: SpinStatus;
  reward_type: RouletteReward | null;
  spun_at: string | null;
  resolved_at: string | null;
}

interface ConfigRow {
  evento_id: string;
  spin_every_n_stamps: number;
  roulette_weights_json: string;
}

const STAMP_COLUMNS = `id, user_id, stand_id, evento_id, scanned_at, zone_level_at_scan,
  applied_multiplier, trivia_result, trivia_answered_at`;
const XP_COLUMNS = `id, user_id, faction_id, evento_id, source_type, reference_id,
  base_xp, multiplier, final_xp, created_at`;
const ACHIEVEMENT_COLUMNS = 'id, user_id, evento_id, code, achievement_id, unlocked_at';
const SPIN_COLUMNS = `id, user_id, evento_id, trigger_stamp_count, status, reward_type,
  spun_at, resolved_at`;
const ATTENDEE_FACTION_COLUMNS = 'id, user_id, evento_id, faction_id, assigned_at';
const EVENT_RATING_COLUMNS = 'id, evento_id, user_id, stars, comment, created_at';

/** Scope de `local_sync_state` con la hora de la última bajada del ranking (Spec 14a). */
export const rankingSyncScope = (eventoId: UUID): string => `gamification_ranking:${eventoId}`;

/** Implementación SQLite (`your-way-v2.db`) del puerto de persistencia del módulo. */
export class GamificationRepository implements GamificationRepositoryPort {
  private readonly database: SQLiteDatabase;
  /** Único sitio con el SQL de valoraciones (Spec 10); comparte la misma `database`. */
  private readonly ratings: RatingRepository;

  constructor(database: SQLiteDatabase) {
    this.database = database;
    this.ratings = new RatingRepository(database);
  }

  async withTransaction<T>(operation: () => Promise<T>): Promise<T> {
    const outcome: { done: boolean; value?: T } = { done: false };
    await enTransaccion(this.database, async () => {
      outcome.value = await operation();
      outcome.done = true;
    });
    if (!outcome.done) {
      throw new Error('La transacción terminó sin resultado.');
    }
    return outcome.value as T;
  }

  getStand(standId: UUID): Promise<GamificationStand | null> {
    return this.database.getFirstAsync<GamificationStand>(
      'SELECT id, name, evento_id FROM stands WHERE id = ? AND deleted_at IS NULL',
      standId,
    );
  }

  getEvento(eventoId: UUID): Promise<GamificationEvento | null> {
    return this.database.getFirstAsync<GamificationEvento>(
      `SELECT id, titulo, fecha_inicio, fecha_fin
       FROM eventos
       WHERE id = ? AND deleted_at IS NULL`,
      eventoId,
    );
  }

  getAttendeeFaction(userId: UUID, eventoId: UUID): Promise<AttendeeFaction | null> {
    return this.database.getFirstAsync<AttendeeFaction>(
      `SELECT ${ATTENDEE_FACTION_COLUMNS}
       FROM attendee_factions
       WHERE user_id = ? AND evento_id = ?`,
      userId,
      eventoId,
    );
  }

  async getStamp(userId: UUID, standId: UUID): Promise<PassportStamp | null> {
    const row = await this.database.getFirstAsync<StampRow>(
      `SELECT ${STAMP_COLUMNS} FROM user_stamps WHERE user_id = ? AND stand_id = ?`,
      userId,
      standId,
    );
    return row ? toStamp(row) : null;
  }

  async listStamps(userId: UUID, eventoId: UUID): Promise<PassportStamp[]> {
    const rows = await this.database.getAllAsync<StampRow>(
      `SELECT ${STAMP_COLUMNS}
       FROM user_stamps
       WHERE user_id = ? AND evento_id = ?
       ORDER BY scanned_at, id`,
      userId,
      eventoId,
    );
    return rows.map(toStamp);
  }

  /** Estands activos del evento ordenados por nombre (pasaporte, Spec 12, US-12.6). */
  listStandsDeEvento(eventoId: UUID): Promise<GamificationStand[]> {
    return this.database.getAllAsync<GamificationStand>(
      `SELECT id, name, evento_id, deleted_at
       FROM stands
       WHERE evento_id = ? AND deleted_at IS NULL
       ORDER BY name COLLATE NOCASE, id`,
      eventoId,
    );
  }

  /** XP final de cada sello del asistente en el evento, por `user_stamps.id`. */
  async xpDeSellos(userId: UUID, eventoId: UUID): Promise<Map<UUID, number>> {
    const rows = await this.database.getAllAsync<{ reference_id: UUID; final_xp: number }>(
      `SELECT reference_id, final_xp
       FROM xp_transactions
       WHERE user_id = ? AND evento_id = ? AND source_type = 'STAMP'`,
      userId,
      eventoId,
    );
    return new Map(rows.map((row) => [row.reference_id, row.final_xp]));
  }

  async insertStamp(stamp: PassportStamp): Promise<void> {
    if (stamp.applied_multiplier !== 1 && stamp.applied_multiplier !== 1.5) {
      throw new Error('Un sello solo admite el multiplicador personal de 1.5.');
    }
    await this.database.runAsync(
      `INSERT INTO user_stamps (
         id, user_id, stand_id, evento_id, scanned_at, zone_level_at_scan,
         applied_multiplier, trivia_result, trivia_answered_at, synced
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      stamp.id,
      stamp.user_id,
      stamp.stand_id,
      stamp.evento_id,
      stamp.scanned_at,
      null,
      stamp.applied_multiplier,
      stamp.trivia_result,
      stamp.trivia_answered_at,
    );
  }


  getRating(userId: UUID, standId: UUID): Promise<StandRating | null> {
    return this.ratings.getRating(userId, standId);
  }

  insertRating(rating: StandRating): Promise<void> {
    return this.ratings.insertRating(rating);
  }

  listRatings(userId: UUID, eventoId: UUID): Promise<StandRating[]> {
    return this.ratings.listRatings(userId, eventoId);
  }

  async insertXpTransaction(transaction: XpTransaction): Promise<boolean> {
    const result = await this.database.runAsync(
      `INSERT OR IGNORE INTO xp_transactions (
         id, user_id, faction_id, evento_id, source_type, reference_id,
         base_xp, multiplier, final_xp, created_at, synced
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      transaction.id,
      transaction.user_id,
      transaction.faction_id,
      transaction.evento_id,
      transaction.source_type,
      transaction.reference_id,
      transaction.base_xp,
      transaction.multiplier,
      transaction.final_xp,
      transaction.created_at,
    );
    return result.changes > 0;
  }

  async countActiveStands(eventoId: UUID): Promise<number> {
    const row = await this.database.getFirstAsync<{ total: number }>(
      'SELECT COUNT(*) AS total FROM stands WHERE evento_id = ? AND deleted_at IS NULL',
      eventoId,
    );
    return row?.total ?? 0;
  }

  async listAchievements(userId: UUID, eventoId: UUID): Promise<UserAchievement[]> {
    const rows = await this.database.getAllAsync<AchievementRow>(
      `SELECT ${ACHIEVEMENT_COLUMNS} FROM user_achievements
       WHERE user_id = ? AND evento_id = ? ORDER BY unlocked_at, id`,
      userId,
      eventoId,
    );
    return rows.map(toUserAchievement);
  }

  async insertAchievement(achievement: UserAchievement): Promise<boolean> {
    const result = await this.database.runAsync(
      `INSERT OR IGNORE INTO user_achievements
         (id, user_id, evento_id, code, achievement_id, unlocked_at, synced)
       VALUES (?, ?, ?, ?, ?, ?, 0)`,
      achievement.id,
      achievement.user_id,
      achievement.evento_id,
      achievement.code,
      achievement.achievement_id,
      achievement.unlocked_at,
    );
    return result.changes > 0;
  }

  async sumXp(userId: UUID, eventoId: UUID): Promise<number> {
    const row = await this.database.getFirstAsync<{ total: number }>(
      `SELECT COALESCE(SUM(final_xp), 0) AS total
       FROM xp_transactions
       WHERE user_id = ? AND evento_id = ?`,
      userId,
      eventoId,
    );
    return row?.total ?? 0;
  }

  async getConfig(eventoId: UUID): Promise<GamificationConfig> {
    const row = await this.database.getFirstAsync<ConfigRow>(
      `SELECT evento_id, spin_every_n_stamps, roulette_weights_json
       FROM gamification_config
       WHERE evento_id = ?`,
      eventoId,
    );
    if (!row) {
      return defaultGamificationConfig(eventoId);
    }
    return {
      evento_id: row.evento_id,
      spin_every_n_stamps:
        Number.isInteger(row.spin_every_n_stamps) && row.spin_every_n_stamps >= 1
          ? row.spin_every_n_stamps
          : DEFAULT_SPIN_EVERY_N_STAMPS,
      roulette_weights: parseRouletteWeights(row.roulette_weights_json),
    };
  }

  listPendingAttendeeFactions(): Promise<AttendeeFaction[]> {
    return this.database.getAllAsync<AttendeeFaction>(
      `SELECT ${ATTENDEE_FACTION_COLUMNS} FROM attendee_factions
       WHERE synced = 0 ORDER BY assigned_at, id`,
    );
  }

  async listPendingStamps(): Promise<PassportStamp[]> {
    const rows = await this.database.getAllAsync<StampRow>(
      `SELECT ${STAMP_COLUMNS} FROM user_stamps WHERE synced = 0 ORDER BY scanned_at, id`,
    );
    return rows.map(toStamp);
  }

  async listPendingRatings(): Promise<PendingStandRating[]> {
    return this.database.getAllAsync<PendingStandRating>(
      `SELECT r.id, r.user_id, r.stand_id, r.stars, r.created_at, s.evento_id
       FROM stand_ratings r
       JOIN stands s ON s.id = r.stand_id
       WHERE r.synced = 0
       ORDER BY r.created_at, r.id`,
    );
  }

  async listPendingAchievements(): Promise<UserAchievement[]> {
    const rows = await this.database.getAllAsync<AchievementRow>(
      `SELECT ${ACHIEVEMENT_COLUMNS} FROM user_achievements
       WHERE synced = 0 ORDER BY unlocked_at, id`,
    );
    return rows.map(toUserAchievement);
  }

  /** Logros activos de un stand o una sala no borrados (Spec 12, US-12.5). */
  listLogrosActivosDeOrigen(origen: OrigenLogro): Promise<EventAchievement[]> {
    const sql =
      origen.tipo === 'STAND'
        ? `SELECT a.id, a.evento_id, a.stand_id, a.zone_id, a.nombre, a.descripcion
           FROM event_achievements a JOIN stands s ON s.id = a.stand_id
           WHERE a.stand_id = ? AND a.deleted_at IS NULL AND s.deleted_at IS NULL
             AND ${ESTAND_FUERA_DE_SALA_VIP}
           ORDER BY a.nombre COLLATE NOCASE, a.id`
        : `SELECT a.id, a.evento_id, a.stand_id, a.zone_id, a.nombre, a.descripcion
           FROM event_achievements a JOIN zones z ON z.id = a.zone_id
           WHERE a.zone_id = ? AND a.deleted_at IS NULL AND z.deleted_at IS NULL
             AND (z.required_role IS NULL OR z.required_role <> 'VIP')
           ORDER BY a.nombre COLLATE NOCASE, a.id`;
    return this.database.getAllAsync<EventAchievement>(sql, origen.id);
  }

  /** Spec 17: logros de estands sellados que la persona aún no tiene (`reconciliarLogrosDeSellos`). */
  listLogrosDeEstandsSellados(userId: UUID, eventoId: UUID): Promise<EventAchievement[]> {
    return this.database.getAllAsync<EventAchievement>(
      `SELECT a.id, a.evento_id, a.stand_id, a.zone_id, a.nombre, a.descripcion
       FROM user_stamps st
       JOIN stands s ON s.id = st.stand_id
       JOIN event_achievements a ON a.stand_id = st.stand_id
       WHERE st.user_id = ? AND a.evento_id = ?
         AND a.deleted_at IS NULL AND s.deleted_at IS NULL
         AND ${ESTAND_FUERA_DE_SALA_VIP}
         AND NOT EXISTS (
           SELECT 1 FROM user_achievements u WHERE u.user_id = st.user_id AND u.achievement_id = a.id
         )
       ORDER BY st.scanned_at, a.nombre COLLATE NOCASE, a.id`,
      userId,
      eventoId,
    );
  }

  /** Spec 17: sala activa del evento para la visita del asistente (`visitarSala`). */
  async getSalaDelEvento(
    zoneId: UUID,
    eventoId: UUID,
  ): Promise<{ id: UUID; name: string; vip: boolean } | null> {
    const row = await this.database.getFirstAsync<{ id: string; name: string; required_role: string | null }>(
      `SELECT id, name, required_role FROM zones
       WHERE id = ? AND evento_id = ? AND deleted_at IS NULL`,
      zoneId,
      eventoId,
    );
    return row ? { id: row.id, name: row.name, vip: row.required_role === 'VIP' } : null;
  }

  /** `INSERT OR IGNORE`: el índice único `(user_id, achievement_id)` evita el duplicado. */
  async insertUserAchievement(row: UserAchievement): Promise<boolean> {
    const result = await this.database.runAsync(
      `INSERT OR IGNORE INTO user_achievements (
         id, user_id, evento_id, code, achievement_id, unlocked_at, synced
       ) VALUES (?, ?, ?, ?, ?, ?, 0)`,
      row.id,
      row.user_id,
      row.evento_id,
      row.code,
      row.achievement_id,
      row.unlocked_at,
    );
    return result.changes > 0;
  }

  async insertDownloadedUserAchievements(rows: readonly UserAchievement[]): Promise<void> {
    if (rows.length === 0) return;
    await enTransaccion(this.database, async () => {
      for (const row of rows) {
        await this.database.runAsync(
          `INSERT OR IGNORE INTO user_achievements (
             id, user_id, evento_id, code, achievement_id, unlocked_at, synced
           ) VALUES (?, ?, ?, ?, ?, ?, 1)`,
          row.id,
          row.user_id,
          row.evento_id,
          row.code,
          row.achievement_id,
          row.unlocked_at,
        );
      }
    });
  }

  async insertDownloadedUserStamps(rows: readonly RemoteUserStamp[]): Promise<void> {
    if (rows.length === 0) return;
    await enTransaccion(this.database, async () => {
      for (const row of rows) {
        // `stand_id` tiene FK local: un estand que aún no bajó el mapa se omite hasta la próxima.
        await this.database.runAsync(
          `INSERT OR IGNORE INTO user_stamps (
             id, user_id, stand_id, evento_id, scanned_at, zone_level_at_scan,
             applied_multiplier, trivia_result, trivia_answered_at, synced
           )
           SELECT ?, ?, ?, ?, ?, NULL, 1.0, 'SKIPPED', NULL, 1
           WHERE EXISTS (SELECT 1 FROM stands WHERE id = ?)`,
          row.id,
          row.user_id,
          row.stand_id,
          row.evento_id,
          row.scanned_at,
          row.stand_id,
        );
      }
    });
  }

  listPendingSpins(): Promise<RouletteSpin[]> {
    return this.database.getAllAsync<SpinRow>(
      `SELECT ${SPIN_COLUMNS} FROM roulette_spins
       WHERE synced = 0 ORDER BY trigger_stamp_count, id`,
    );
  }

  listPendingXpTransactions(): Promise<XpTransaction[]> {
    return this.database.getAllAsync<XpRow>(
      `SELECT ${XP_COLUMNS} FROM xp_transactions WHERE synced = 0 ORDER BY created_at, id`,
    );
  }

  async listPendingEventRatings(): Promise<EventRating[]> {
    const rows = await this.database.getAllAsync<EventRating>(
      `SELECT ${EVENT_RATING_COLUMNS} FROM event_ratings WHERE synced = 0 ORDER BY created_at, id`,
    );
    return rows.map(toEventRating);
  }

  /**
   * Valoraciones del evento bajadas por su organizador (Spec 14b, US-14b.6): solo `synced = 1`,
   * de la más reciente a la más antigua.
   */
  async listEventRatings(eventoId: UUID): Promise<EventRating[]> {
    const rows = await this.database.getAllAsync<EventRating>(
      `SELECT ${EVENT_RATING_COLUMNS} FROM event_ratings
       WHERE evento_id = ? AND synced = 1 ORDER BY created_at DESC, id DESC`,
      eventoId,
    );
    return rows.map(toEventRating);
  }

  async getEventRating(userId: UUID, eventoId: UUID): Promise<EventRating | null> {
    const row = await this.database.getFirstAsync<EventRating>(
      `SELECT ${EVENT_RATING_COLUMNS} FROM event_ratings WHERE user_id = ? AND evento_id = ?`,
      userId,
      eventoId,
    );
    return row ? toEventRating(row) : null;
  }

  async insertEventRating(rating: EventRating): Promise<void> {
    await this.database.runAsync(
      `INSERT INTO event_ratings (id, evento_id, user_id, stars, comment, created_at, synced)
       VALUES (?, ?, ?, ?, ?, ?, 0)`,
      rating.id,
      rating.evento_id,
      rating.user_id,
      rating.stars,
      rating.comment,
      rating.created_at,
    );
  }

  /** Solo los intentos cerrados: uno en curso aún puede cambiar de resultado (Spec 13). */
  async listPendingRetoIntentos(): Promise<RetoIntento[]> {
    const rows = await this.database.getAllAsync<RetoIntento>(
      `SELECT id, reto_id, stand_id, evento_id, user_id, resultado, aciertos, puntuacion, created_at
       FROM reto_intentos WHERE synced = 0 AND en_curso = 0 ORDER BY created_at, id`,
    );
    return rows.map((row) => ({ ...row }));
  }

  async insertDownloadedEventRatings(rows: readonly EventRating[]): Promise<void> {
    if (rows.length === 0) return;
    await enTransaccion(this.database, async () => {
      for (const row of rows) {
        await this.database.runAsync(
          `INSERT OR IGNORE INTO event_ratings (
             id, evento_id, user_id, stars, comment, created_at, synced
           ) VALUES (?, ?, ?, ?, ?, ?, 1)`,
          row.id,
          row.evento_id,
          row.user_id,
          row.stars,
          row.comment,
          row.created_at,
        );
      }
    });
  }

  async replaceRankingCache(
    eventoId: UUID,
    rows: readonly RemoteStandRankingRow[],
    syncedAt: IsoDateTime,
  ): Promise<void> {
    await enTransaccion(this.database, async () => {
      await this.database.runAsync('DELETE FROM ranking_cache WHERE evento_id = ?', eventoId);
      for (const row of rows) {
        await this.database.runAsync(
          `INSERT INTO ranking_cache (evento_id, stand_id, score, rating_count, average, stamp_count)
           VALUES (?, ?, ?, ?, ?, ?)`,
          eventoId,
          row.stand_id,
          row.bayesian_score,
          row.rating_count,
          row.average_stars,
          row.stamp_count,
        );
      }
      await this.database.runAsync(
        `INSERT INTO local_sync_state (scope, last_synced_at) VALUES (?, ?)
         ON CONFLICT(scope) DO UPDATE SET last_synced_at = excluded.last_synced_at`,
        rankingSyncScope(eventoId),
        syncedAt,
      );
    });
  }

  async markSynced(table: SyncableGamificationTable, ids: readonly UUID[]): Promise<void> {
    // El nombre de tabla se interpola: solo se aceptan las de la lista blanca.
    if (!SYNCABLE_TABLES.has(table)) {
      throw new Error(`Tabla no sincronizable: ${String(table)}`);
    }
    for (let offset = 0; offset < ids.length; offset += MARK_SYNCED_CHUNK) {
      const chunk = ids.slice(offset, offset + MARK_SYNCED_CHUNK);
      const placeholders = chunk.map(() => '?').join(', ');
      await this.database.runAsync(
        `UPDATE ${table} SET synced = 1 WHERE synced = 0 AND id IN (${placeholders})`,
        ...chunk,
      );
    }
  }
}

/** Copia la fila a un objeto plano (los drivers pueden devolver objetos sin prototipo). */
function toEventRating(row: EventRating): EventRating {
  return {
    id: row.id,
    evento_id: row.evento_id,
    user_id: row.user_id,
    stars: row.stars,
    comment: row.comment,
    created_at: row.created_at,
  };
}

function toStamp(row: StampRow): PassportStamp {
  return {
    id: row.id,
    user_id: row.user_id,
    stand_id: row.stand_id,
    evento_id: row.evento_id,
    scanned_at: row.scanned_at,
    zone_level_at_scan: null,
    applied_multiplier: row.applied_multiplier,
    trivia_result: row.trivia_result,
    trivia_answered_at: row.trivia_answered_at,
  };
}

/** Pesos inválidos (no enteros, negativos o que no suman 100) → valores por defecto. */
function parseRouletteWeights(json: string): RouletteWeights {
  const value = parseJson(json);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ...DEFAULT_ROULETTE_WEIGHTS };
  }
  const record = value as Record<string, unknown>;
  const weights = { ...DEFAULT_ROULETTE_WEIGHTS };
  let total = 0;
  for (const reward of ROULETTE_REWARDS) {
    const weight = record[reward];
    if (typeof weight !== 'number' || !Number.isInteger(weight) || weight < 0) {
      return { ...DEFAULT_ROULETTE_WEIGHTS };
    }
    weights[reward] = weight;
    total += weight;
  }
  return total === 100 ? weights : { ...DEFAULT_ROULETTE_WEIGHTS };
}

function parseJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
