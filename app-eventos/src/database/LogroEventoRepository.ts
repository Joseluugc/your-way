import type { SQLiteDatabase } from 'expo-sqlite';
import { ESTAND_FUERA_DE_SALA_VIP } from './sqlLogrosVip.ts';
import { enTransaccion } from './transaccion.ts';
import type { ClockPort } from '../domain/gamification/ports.ts';
import {
  LOGROS_RETIRADOS,
  type CambiosLogros,
  type EventAchievement,
  type LogroSincronizable,
} from '../domain/gamification/logrosEvento.ts';
import type { UUID } from '../domain/map/mapTypes.ts';
import { systemClock } from '../lib/systemAdapters.ts';

/**
 * Logros configurables de stands y salas en SQLite (Spec 12, TASK-41). Escribe primero en local y
 * deja las filas `PENDING`; la subida es de la sincronización del mapa.
 * Solo `import type` de `expo-sqlite`: los tests lo ejecutan con Node.
 */

const COLUMNAS = 'id, evento_id, stand_id, zone_id, nombre, descripcion';
const COLUMNAS_SYNC = `${COLUMNAS}, updated_at, deleted_at`;
/** Condición SQL que excluye los logros retirados (Spec 17). Los ids son constantes, no entrada. */
const NO_RETIRADO = `a.id NOT IN (${LOGROS_RETIRADOS.map((id) => `'${id}'`).join(', ')})`;
/**
 * Logro vigente: activo, de un estand o una sala no borrados y fuera de las salas VIP, que no
 * tienen logros (Spec 17): ni los de la sala ni los de un estand situado en ella. Necesita
 * `LEFT JOIN stands s` y `LEFT JOIN zones z` sobre `a`.
 */
const LOGRO_VIGENTE = `a.deleted_at IS NULL AND s.deleted_at IS NULL AND z.deleted_at IS NULL
         AND (z.required_role IS NULL OR z.required_role <> 'VIP')
         AND ${ESTAND_FUERA_DE_SALA_VIP} AND ${NO_RETIRADO}`;

export class LogroEventoRepository {
  private readonly db: SQLiteDatabase;
  private readonly clock: ClockPort;

  constructor(db: SQLiteDatabase, clock: ClockPort = systemClock) {
    this.db = db;
    this.clock = clock;
  }

  /** Logros activos del evento, de stands y salas no borrados. */
  getLogrosDeEvento(eventoId: UUID): Promise<EventAchievement[]> {
    return this.db.getAllAsync<EventAchievement>(
      `SELECT a.id, a.evento_id, a.stand_id, a.zone_id, a.nombre, a.descripcion
       FROM event_achievements a
       LEFT JOIN stands s ON s.id = a.stand_id
       LEFT JOIN zones z ON z.id = a.zone_id
       WHERE a.evento_id = ? AND ${LOGRO_VIGENTE}
       ORDER BY a.nombre COLLATE NOCASE, a.id`,
      eventoId,
    );
  }

  /**
   * Logros configurables que tiene la persona en el evento (Spec 12, US-12.5). Solo los vigentes
   * (Spec 17): un logro quitado, o de una sala VIP, deja de verse aunque ya se tuviera, para que el
   * pasaporte case con los logros y los sellos del evento.
   */
  getLogrosConseguidos(
    userId: UUID,
    eventoId: UUID,
  ): Promise<(EventAchievement & { unlocked_at: string })[]> {
    return this.db.getAllAsync<EventAchievement & { unlocked_at: string }>(
      `SELECT a.id, a.evento_id, a.stand_id, a.zone_id, a.nombre, a.descripcion, u.unlocked_at
       FROM user_achievements u
       JOIN event_achievements a ON a.id = u.achievement_id
       LEFT JOIN stands s ON s.id = a.stand_id
       LEFT JOIN zones z ON z.id = a.zone_id
       WHERE u.user_id = ? AND a.evento_id = ? AND ${LOGRO_VIGENTE}
       ORDER BY u.unlocked_at DESC, a.id`,
      userId,
      eventoId,
    );
  }

  /** Guarda los cambios calculados por `calcularCambiosLogros` en una transacción. */
  async guardarCambios(cambios: CambiosLogros): Promise<void> {
    if (cambios.guardar.length === 0 && cambios.quitar.length === 0) return;
    const ahora = this.clock.now().toISOString();
    await enTransaccion(this.db, async () => {
      for (const logro of cambios.guardar) {
        await this.db.runAsync(
          `INSERT INTO event_achievements (
             id, evento_id, stand_id, zone_id, nombre, descripcion, updated_at, deleted_at, sync_status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'PENDING')
           ON CONFLICT(id) DO UPDATE SET
             nombre = excluded.nombre,
             descripcion = excluded.descripcion,
             updated_at = excluded.updated_at,
             deleted_at = NULL,
             sync_status = 'PENDING'`,
          logro.id,
          logro.evento_id,
          logro.stand_id,
          logro.zone_id,
          logro.nombre,
          logro.descripcion,
          ahora,
        );
      }
      for (const id of cambios.quitar) {
        await this.db.runAsync(
          `UPDATE event_achievements SET deleted_at = ?, updated_at = ?, sync_status = 'PENDING'
           WHERE id = ? AND deleted_at IS NULL`,
          ahora,
          ahora,
          id,
        );
      }
    });
  }

  /**
   * Refleja en local el borrado de un stand o una sala hecho por la RPC (`borrar_stand`,
   * `borrar_sala`), que ya quitó sus logros en el servidor. No abre transacción.
   */
  async quitarLogrosDeOrigenBorrado(
    columna: 'stand_id' | 'zone_id',
    origenId: UUID,
    deletedAt: string,
  ): Promise<void> {
    await this.db.runAsync(
      `UPDATE event_achievements SET deleted_at = ?, updated_at = ?, sync_status = 'SYNCED'
       WHERE ${columna} = ? AND deleted_at IS NULL`,
      deletedAt,
      deletedAt,
      origenId,
    );
  }

  /** Logros `PENDING` del evento (incluidos los quitados), para subirlos. */
  getPendientes(eventoId: UUID): Promise<LogroSincronizable[]> {
    return this.db.getAllAsync<LogroSincronizable>(
      `SELECT ${COLUMNAS_SYNC} FROM event_achievements
       WHERE evento_id = ? AND sync_status = 'PENDING'
       ORDER BY updated_at, id`,
      eventoId,
    );
  }

  /** Marca `SYNCED` solo si el logro no cambió desde que se leyó para subirlo. */
  async marcarSincronizado(subido: LogroSincronizable): Promise<void> {
    await this.db.runAsync(
      `UPDATE event_achievements SET sync_status = 'SYNCED'
       WHERE id = ? AND updated_at = ? AND deleted_at IS ? AND sync_status = 'PENDING'`,
      subido.id,
      subido.updated_at,
      subido.deleted_at,
    );
  }

  /**
   * Aplica los logros bajados de Supabase sin pisar los `PENDING` locales. No abre transacción:
   * lo llama `MapRepository` dentro de la suya.
   */
  async aplicarRemotos(logros: readonly LogroSincronizable[]): Promise<void> {
    for (const logro of logros) {
      // Spec 17: un logro retirado no vuelve aunque el servidor aún lo tenga activo.
      if (LOGROS_RETIRADOS.includes(logro.id)) continue;
      await this.db.runAsync(
        `INSERT INTO event_achievements (
           id, evento_id, stand_id, zone_id, nombre, descripcion, updated_at, deleted_at, sync_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED')
         ON CONFLICT(id) DO UPDATE SET
           evento_id = excluded.evento_id,
           stand_id = excluded.stand_id,
           zone_id = excluded.zone_id,
           nombre = excluded.nombre,
           descripcion = excluded.descripcion,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at,
           sync_status = 'SYNCED'
         WHERE event_achievements.sync_status != 'PENDING'`,
        logro.id,
        logro.evento_id,
        logro.stand_id,
        logro.zone_id,
        logro.nombre,
        logro.descripcion,
        logro.updated_at,
        logro.deleted_at,
      );
    }
  }
}
