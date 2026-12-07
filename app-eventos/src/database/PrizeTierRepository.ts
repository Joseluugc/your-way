import type { SQLiteDatabase } from 'expo-sqlite';
import { enTransaccion } from './transaccion.ts';
import type { ClockPort } from '../domain/gamification/ports.ts';
import type { CambiosTramos, TramoSincronizable } from '../domain/gamification/premios.ts';
import type { PrizeTier } from '../domain/gamification/types.ts';
import type { UUID } from '../domain/map/mapTypes.ts';
import { systemClock } from '../lib/systemAdapters.ts';

/**
 * Tramos de premio del evento en SQLite (Spec 12, TASK-44). Escribe primero en local y deja las
 * filas `PENDING`; la subida es de la sincronización del mapa.
 * Solo `import type` de `expo-sqlite`: los tests lo ejecutan con Node.
 */

const COLUMNAS_SYNC = 'id, evento_id, porcentaje_minimo, premio, updated_at, deleted_at';

export class PrizeTierRepository {
  private readonly db: SQLiteDatabase;
  private readonly clock: ClockPort;

  constructor(db: SQLiteDatabase, clock: ClockPort = systemClock) {
    this.db = db;
    this.clock = clock;
  }

  /** Tramos activos del evento, de menor a mayor porcentaje. */
  getTramos(eventoId: UUID): Promise<PrizeTier[]> {
    return this.db.getAllAsync<PrizeTier>(
      `SELECT id, evento_id, porcentaje_minimo, premio FROM prize_tiers
       WHERE evento_id = ? AND deleted_at IS NULL
       ORDER BY porcentaje_minimo, id`,
      eventoId,
    );
  }

  /** Guarda los cambios calculados por `calcularCambiosTramos` en una transacción. */
  async guardarCambios(cambios: CambiosTramos): Promise<void> {
    if (cambios.guardar.length === 0 && cambios.quitar.length === 0) return;
    const ahora = this.clock.now().toISOString();
    await enTransaccion(this.db, async () => {
      for (const id of cambios.quitar) {
        await this.db.runAsync(
          `UPDATE prize_tiers SET deleted_at = ?, updated_at = ?, sync_status = 'PENDING'
           WHERE id = ? AND deleted_at IS NULL`,
          ahora,
          ahora,
          id,
        );
      }
      for (const tramo of cambios.guardar) {
        await this.db.runAsync(
          `INSERT INTO prize_tiers (
             id, evento_id, porcentaje_minimo, premio, updated_at, deleted_at, sync_status
           ) VALUES (?, ?, ?, ?, ?, NULL, 'PENDING')
           ON CONFLICT(id) DO UPDATE SET
             premio = excluded.premio,
             updated_at = excluded.updated_at,
             sync_status = 'PENDING'`,
          tramo.id,
          tramo.evento_id,
          tramo.porcentaje_minimo,
          tramo.premio,
          ahora,
        );
      }
    });
  }

  /** Tramos `PENDING` del evento (incluidos los quitados), para subirlos. */
  getPendientes(eventoId: UUID): Promise<TramoSincronizable[]> {
    return this.db.getAllAsync<TramoSincronizable>(
      `SELECT ${COLUMNAS_SYNC} FROM prize_tiers
       WHERE evento_id = ? AND sync_status = 'PENDING'
       ORDER BY updated_at, id`,
      eventoId,
    );
  }

  /** Marca `SYNCED` solo si el tramo no cambió desde que se leyó para subirlo. */
  async marcarSincronizado(subido: TramoSincronizable): Promise<void> {
    await this.db.runAsync(
      `UPDATE prize_tiers SET sync_status = 'SYNCED'
       WHERE id = ? AND updated_at = ? AND deleted_at IS ? AND sync_status = 'PENDING'`,
      subido.id,
      subido.updated_at,
      subido.deleted_at,
    );
  }

  /**
   * Aplica los tramos bajados de Supabase sin pisar los `PENDING` locales. No abre transacción:
   * lo llama `MapRepository` dentro de la suya.
   */
  async aplicarRemotos(tramos: readonly TramoSincronizable[]): Promise<void> {
    for (const tramo of tramos) {
      await this.db.runAsync(
        `INSERT INTO prize_tiers (
           id, evento_id, porcentaje_minimo, premio, updated_at, deleted_at, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, 'SYNCED')
         ON CONFLICT(id) DO UPDATE SET
           evento_id = excluded.evento_id,
           porcentaje_minimo = excluded.porcentaje_minimo,
           premio = excluded.premio,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at,
           sync_status = 'SYNCED'
         WHERE prize_tiers.sync_status != 'PENDING'`,
        tramo.id,
        tramo.evento_id,
        tramo.porcentaje_minimo,
        tramo.premio,
        tramo.updated_at,
        tramo.deleted_at,
      );
    }
  }
}
