import type { SQLiteDatabase } from 'expo-sqlite';
import type { OccupancyLevel, StarRating } from '../domain/gamification/events.ts';
import type { ClockPort, IdGeneratorPort } from '../domain/gamification/ports.ts';
import { RatingError, assertCanRate } from '../domain/gamification/rating.ts';
import type {
  PassportStamp,
  StandRating,
  TriviaResult,
  UUID,
} from '../domain/gamification/types.ts';
import { cryptoIds, systemClock } from '../lib/systemAdapters.ts';

/**
 * Valoraciones de estands sobre `stand_ratings` (Spec 10, US-10.2).
 * Escribe primero en SQLite con `synced = 0`; la subida a Supabase es de la sincronización
 * de gamificación (Spec 04). Solo `import type` de `expo-sqlite`: los tests lo ejecutan con Node.
 */

// Los CHECK de la migración nº 4 garantizan los dominios de las columnas.
interface RatingRow {
  id: string;
  user_id: string;
  stand_id: string;
  stars: StarRating;
  created_at: string;
}

interface StampRow {
  id: string;
  user_id: string;
  stand_id: string;
  evento_id: string;
  scanned_at: string;
  zone_level_at_scan: OccupancyLevel | null;
  applied_multiplier: number;
  trivia_result: TriviaResult;
  trivia_answered_at: string | null;
}

const RATING_COLUMNS = 'id, user_id, stand_id, stars, created_at';
const STAMP_COLUMNS = `id, user_id, stand_id, evento_id, scanned_at, zone_level_at_scan,
  applied_multiplier, trivia_result, trivia_answered_at`;

/** Copia la fila a un objeto plano (los drivers pueden devolver objetos sin prototipo). */
function toRating(row: RatingRow): StandRating {
  return {
    id: row.id,
    user_id: row.user_id,
    stand_id: row.stand_id,
    stars: row.stars,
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
    zone_level_at_scan: row.zone_level_at_scan,
    applied_multiplier: row.applied_multiplier,
    trivia_result: row.trivia_result,
    trivia_answered_at: row.trivia_answered_at,
  };
}

/**
 * `UNIQUE (user_id, stand_id)` de `stand_ratings` (mismo texto en expo-sqlite y node:sqlite).
 * No usa `instanceof Error`: el error puede venir de otro contexto (p. ej. node:sqlite bajo Jest).
 */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('message' in error)) return false;
  return String(error.message).includes('UNIQUE constraint failed');
}

export class RatingRepository {
  private readonly database: SQLiteDatabase;
  private readonly ids: IdGeneratorPort;
  private readonly clock: ClockPort;

  constructor(
    database: SQLiteDatabase,
    ids: IdGeneratorPort = cryptoIds,
    clock: ClockPort = systemClock,
  ) {
    this.database = database;
    this.ids = ids;
    this.clock = clock;
  }

  /**
   * Valora un estand sellado. Lanza `RatingError` si la nota no es un entero 1..5, si no hay
   * sello o si ya estaba valorado (también si otra llamada simultánea insertó antes).
   */
  async rateStand(input: { userId: UUID; standId: UUID; score: number }): Promise<StandRating> {
    const stamp = await this.getStamp(input.userId, input.standId);
    const existingRating = await this.getRating(input.userId, input.standId);
    const check = { score: input.score, stamp, existingRating };
    assertCanRate(check);

    const rating: StandRating = {
      id: this.ids.uuid(),
      user_id: input.userId,
      stand_id: input.standId,
      stars: check.score,
      created_at: this.clock.now().toISOString(),
    };
    try {
      await this.insertRating(rating);
    } catch (error) {
      if (isUniqueViolation(error)) throw new RatingError('ALREADY_RATED');
      throw error;
    }
    return rating;
  }

  async getRating(userId: UUID, standId: UUID): Promise<StandRating | null> {
    const row = await this.database.getFirstAsync<RatingRow>(
      `SELECT ${RATING_COLUMNS} FROM stand_ratings WHERE user_id = ? AND stand_id = ?`,
      userId,
      standId,
    );
    return row ? toRating(row) : null;
  }

  async insertRating(rating: StandRating): Promise<void> {
    await this.database.runAsync(
      `INSERT INTO stand_ratings (id, user_id, stand_id, stars, created_at, synced)
       VALUES (?, ?, ?, ?, ?, 0)`,
      rating.id,
      rating.user_id,
      rating.stand_id,
      rating.stars,
      rating.created_at,
    );
  }

  /** Valoraciones del asistente en los estands del evento. */
  async listRatings(userId: UUID, eventoId: UUID): Promise<StandRating[]> {
    const rows = await this.database.getAllAsync<RatingRow>(
      `SELECT rating.id, rating.user_id, rating.stand_id, rating.stars, rating.created_at
       FROM stand_ratings AS rating
       JOIN stands AS stand ON stand.id = rating.stand_id
       WHERE rating.user_id = ? AND stand.evento_id = ?
       ORDER BY rating.created_at, rating.id`,
      userId,
      eventoId,
    );
    return rows.map(toRating);
  }

  private async getStamp(userId: UUID, standId: UUID): Promise<PassportStamp | null> {
    const row = await this.database.getFirstAsync<StampRow>(
      `SELECT ${STAMP_COLUMNS} FROM user_stamps WHERE user_id = ? AND stand_id = ?`,
      userId,
      standId,
    );
    return row ? toStamp(row) : null;
  }
}
