// app-eventos/src/database/AccessLogRepository.ts
import type { SQLiteDatabase } from 'expo-sqlite';
import { enTransaccion } from './transaccion.ts';
import { guardarCursor, leerCursorGuardado } from './syncCursor.ts';
import type { AccesoLocal, AccesoRemoto, AccesoSyncLocalPort } from '../domain/b2b/syncAccesos.ts';
import {
  AccessSequenceError,
  checkAccessSequence,
  createAccessLog,
  type AccessLogDependencies,
  type NewAccessLog,
  type PreviousAccessLog,
} from '../domain/b2b/accessLog.ts';
import type { AccessAction, UUID } from '../domain/map/mapTypes';

/**
 * Guarda en SQLite las entradas y salidas del control de puertas.
 * Rechaza dobles entradas y salidas sin entrada (AccessSequenceError), contando también las
 * registradas en otros móviles que ya bajó la sincronización (`syncAccesos`).
 * Las columnas de sincronización las añade la migración 8 (TASK-15).
 */
export class AccessLogRepository implements AccesoSyncLocalPort {
  private readonly database: SQLiteDatabase;
  private readonly dependencies: AccessLogDependencies;

  constructor(database: SQLiteDatabase, dependencies: AccessLogDependencies = {}) {
    this.database = database;
    this.dependencies = dependencies;
  }

  registerEntry(userId: UUID, zoneId: UUID): Promise<NewAccessLog> {
    return this.register(userId, zoneId, 'ENTRY');
  }

  registerExit(userId: UUID, zoneId: UUID): Promise<NewAccessLog> {
    return this.register(userId, zoneId, 'EXIT');
  }

  private async register(userId: UUID, zoneId: UUID, action: AccessAction): Promise<NewAccessLog> {
    const log = createAccessLog({ userId, zoneId, action }, this.dependencies);

    const previousLogs = await this.database.getAllAsync<PreviousAccessLog>(
      `SELECT id, action, timestamp FROM access_logs
       WHERE user_id = ? AND zone_id = ? AND deleted_at IS NULL`,
      userId,
      zoneId,
    );
    const violation = checkAccessSequence(previousLogs, action);
    if (violation !== null) {
      throw new AccessSequenceError(violation);
    }

    await this.database.runAsync(
      `INSERT INTO access_logs (id, user_id, zone_id, action, timestamp, updated_at, sync_status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      log.id,
      log.user_id,
      log.zone_id,
      log.action,
      log.timestamp,
      log.timestamp,
      log.sync_status,
    );
    return log;
  }

  pendientes(eventoId: string): Promise<AccesoLocal[]> {
    return this.database.getAllAsync<AccesoLocal>(
      `SELECT access_logs.id, access_logs.user_id AS userId, access_logs.zone_id AS zoneId,
              access_logs.action, access_logs.timestamp
       FROM access_logs
       JOIN zones ON zones.id = access_logs.zone_id
       WHERE zones.evento_id = ? AND access_logs.sync_status = 'pending'
         AND access_logs.deleted_at IS NULL
         AND access_logs.user_id IS NOT NULL AND access_logs.timestamp IS NOT NULL
       ORDER BY access_logs.timestamp ASC, access_logs.id ASC`,
      eventoId,
    );
  }

  async marcarSincronizado(id: string): Promise<void> {
    await this.database.runAsync(`UPDATE access_logs SET sync_status = 'synced' WHERE id = ?`, id);
  }

  async descartar(id: string, ahora: string): Promise<void> {
    await this.database.runAsync(
      `UPDATE access_logs SET deleted_at = ?, updated_at = ?, sync_status = 'synced' WHERE id = ?`,
      ahora,
      ahora,
      id,
    );
  }

  cursorGuardado(scope: string): Promise<string | null> {
    return leerCursorGuardado(this.database, scope);
  }

  /**
   * Guarda los registros de otras puertas con su persona. La persona solo se enlaza si está en el
   * `users` local (si no, tampoco se podría leer su pulsera en este móvil); el snapshot del mapa,
   * que no trae `user_id`, nunca la borra.
   */
  async aplicarAccesosRemotos(filas: AccesoRemoto[], scope: string, cursor: string): Promise<void> {
    await enTransaccion(this.database, async () => {
      for (const fila of filas) {
        const zona = await this.database.getFirstAsync<{ id: string }>(
          'SELECT id FROM zones WHERE id = ?',
          fila.zoneId,
        );
        if (!zona) continue; // Sala borrada o aún no bajada: no cuenta para ninguna puerta.
        await this.database.runAsync(
          `INSERT INTO access_logs (id, user_id, zone_id, action, timestamp, updated_at, sync_status)
           VALUES (?, (SELECT id FROM users WHERE id = ?), ?, ?, ?, ?, 'synced')
           ON CONFLICT(id) DO UPDATE SET
             user_id = COALESCE(excluded.user_id, access_logs.user_id),
             zone_id = excluded.zone_id,
             action = excluded.action,
             timestamp = excluded.timestamp,
             updated_at = excluded.updated_at,
             sync_status = 'synced'`,
          fila.id,
          fila.userId,
          fila.zoneId,
          fila.action,
          fila.timestamp,
          fila.updatedAt,
        );
      }
      await guardarCursor(this.database, scope, cursor);
    });
  }
}
