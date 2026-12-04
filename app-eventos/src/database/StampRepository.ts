import type { SQLiteDatabase } from 'expo-sqlite';
import type { ClockPort, IdGeneratorPort } from '../domain/gamification/ports.ts';
import {
  stampStand,
  type StampStandInput,
  type StampStandResult,
} from '../domain/gamification/stamp.ts';
import type { PassportStamp, UUID } from '../domain/gamification/types.ts';
import { cryptoIds, systemClock } from '../lib/systemAdapters.ts';
import { GamificationRepository } from './GamificationRepository.ts';

/**
 * `UNIQUE (user_id, stand_id)` de `user_stamps` (mismo texto en expo-sqlite y node:sqlite).
 * No usa `instanceof Error`: el error puede venir de otro contexto (p. ej. node:sqlite bajo Jest).
 */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('message' in error)) return false;
  return String(error.message).includes('UNIQUE constraint failed');
}

/**
 * Sellos del pasaporte en SQLite (TASK-22). Guarda en `user_stamps`, la tabla de la Spec 04
 * que leen el pasaporte, `RatingRepository` y la sincronización de gamificación, con UUID v4
 * y `synced = 0` (pendiente de subir; las tablas de gamificación usan `synced` en lugar de
 * `sync_status`). Funciona sin conexión: nunca accede a la red.
 */
export class StampRepository {
  private readonly gamification: GamificationRepository;
  private readonly ids: IdGeneratorPort;
  private readonly clock: ClockPort;

  constructor(
    database: SQLiteDatabase,
    ids: IdGeneratorPort = cryptoIds,
    clock: ClockPort = systemClock,
  ) {
    this.gamification = new GamificationRepository(database);
    this.ids = ids;
    this.clock = clock;
  }

  /**
   * Sella el estand con +100 XP. Escanearlo otra vez devuelve `ALREADY_STAMPED` sin escribir:
   * también si otra lectura lo selló a la vez y salta el `UNIQUE`.
   */
  async stampStand(input: StampStandInput): Promise<StampStandResult> {
    const deps = { repository: this.gamification, ids: this.ids, clock: this.clock };
    try {
      return await stampStand(deps, input);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // La transacción se deshizo: se repite y ahora encuentra el sello que ganó la carrera.
      return stampStand(deps, input);
    }
  }

  getStamp(userId: UUID, standId: UUID): Promise<PassportStamp | null> {
    return this.gamification.getStamp(userId, standId);
  }
}
