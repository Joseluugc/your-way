import type { SQLiteDatabase } from 'expo-sqlite';
import { enTransaccion } from './transaccion.ts';
import type { AccessLog, MapAreaPoint, Stand, Zone } from '../domain/map/mapTypes';
import { validarAreaSala } from '../domain/map/areaSala.ts';
import { asignarSalaDeStand } from '../domain/map/standZoneAssignment.ts';
import type {
  MapSyncRepositoryPort,
  MapSyncUser,
  RemoteMapSnapshot,
} from '../domain/map/syncMapAndOccupancy';
import type { RetoSincronizable } from '../domain/retos/sincronizacion.ts';
import type { Evento } from './eventQueries.ts';
import { getEventos } from './eventQueries.ts';
import { RetoRepository } from './RetoRepository.ts';
import { LogroEventoRepository } from './LogroEventoRepository.ts';
import { PrizeTierRepository } from './PrizeTierRepository.ts';
import type { LogroSincronizable } from '../domain/gamification/logrosEvento.ts';
import type { TramoSincronizable } from '../domain/gamification/premios.ts';

interface SyncStateRow {
  last_synced_at: string;
}

interface ZoneRow extends Omit<Zone, 'area'> {
  area_json: string | null;
}

export class MapRepository implements MapSyncRepositoryPort {
  private readonly database: SQLiteDatabase;
  /** Retos de los stands (Spec 13): se sincronizan con el mapa. */
  private readonly retos: RetoRepository;
  /** Logros de stands y salas (Spec 12): se sincronizan con el mapa. */
  private readonly logros: LogroEventoRepository;
  /** Tramos de premio (Spec 12, TASK-44): se sincronizan con el mapa. */
  private readonly tramos: PrizeTierRepository;

  constructor(database: SQLiteDatabase) {
    this.database = database;
    this.retos = new RetoRepository(database);
    this.logros = new LogroEventoRepository(database);
    this.tramos = new PrizeTierRepository(database);
  }

  getPendingTramos(eventId: string): Promise<TramoSincronizable[]> {
    return this.tramos.getPendientes(eventId);
  }

  markTramoSynced(tramo: TramoSincronizable): Promise<void> {
    return this.tramos.marcarSincronizado(tramo);
  }

  getPendingLogros(eventId: string): Promise<LogroSincronizable[]> {
    return this.logros.getPendientes(eventId);
  }

  markLogroSynced(logro: LogroSincronizable): Promise<void> {
    return this.logros.marcarSincronizado(logro);
  }

  getPendingRetos(eventId: string): Promise<RetoSincronizable[]> {
    return this.retos.getRetosPendientes(eventId);
  }

  markRetoSynced(reto: RetoSincronizable): Promise<void> {
    return this.retos.marcarRetoSincronizado(reto);
  }

  /**
   * Guarda en el `users` local al expositor elegido en el selector (Spec 13, TASK-46), para que
   * `stands.owner_id` pueda referenciarlo sin esperar a la sincronización del mapa. El `role`
   * local es su rol en el evento.
   */
  async guardarExpositorLocal(
    expositor: { id: string; nombre: string; email: string },
    eventoId: string,
  ): Promise<void> {
    await this.database.runAsync(
      `INSERT INTO users (id, name, email, role, evento_id) VALUES (?, ?, ?, 'EXHIBITOR', ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name, email = excluded.email, role = 'EXHIBITOR', evento_id = excluded.evento_id`,
      expositor.id,
      expositor.nombre,
      expositor.email,
      eventoId,
    );
  }

  getStands(eventId?: string | null): Promise<Stand[]> {
    if (!eventId) {
      return this.database.getAllAsync<Stand>(`
        SELECT id, name, owner_id, map_x, map_y, evento_id, zone_id, creado_por, deleted_at, sync_status
        FROM stands
        WHERE deleted_at IS NULL
        ORDER BY name COLLATE NOCASE
      `);
    }

    return this.database.getAllAsync<Stand>(
      `SELECT id, name, owner_id, map_x, map_y, evento_id, zone_id, creado_por, deleted_at, sync_status
       FROM stands
       WHERE evento_id = ? AND deleted_at IS NULL
       ORDER BY name COLLATE NOCASE`,
      eventId,
    );
  }

  getEvents(): Promise<Evento[]> {
    return getEventos(this.database);
  }

  getPendingStands(eventId?: string | null): Promise<Stand[]> {
    if (eventId) {
      return this.database.getAllAsync<Stand>(
        `SELECT id, name, owner_id, map_x, map_y, evento_id, zone_id, creado_por, deleted_at, sync_status
         FROM stands
         WHERE sync_status = 'PENDING' AND evento_id = ? AND deleted_at IS NULL
         ORDER BY name COLLATE NOCASE`,
        eventId,
      );
    }

    return this.database.getAllAsync<Stand>(`
      SELECT id, name, owner_id, map_x, map_y, evento_id, zone_id, creado_por, deleted_at, sync_status
      FROM stands
      WHERE sync_status = 'PENDING' AND deleted_at IS NULL
      ORDER BY name COLLATE NOCASE
    `);
  }

  async saveStand(stand: Stand): Promise<void> {
    if (stand.owner_id !== null) {
      const owner = await this.database.getFirstAsync<{ id: string }>(
        'SELECT id FROM users WHERE id = ?',
        stand.owner_id,
      );
      if (!owner) {
        throw new Error(
          'El propietario no existe en la base de datos local. Sincroniza los usuarios o deja el campo vacío.',
        );
      }
    }

    await this.database.runAsync(
      `INSERT INTO stands (
         id, name, owner_id, map_x, map_y, evento_id, zone_id, creado_por, deleted_at, sync_status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'PENDING')
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         owner_id = excluded.owner_id,
         map_x = excluded.map_x,
         map_y = excluded.map_y,
         evento_id = excluded.evento_id,
         zone_id = excluded.zone_id,
         deleted_at = NULL,
         sync_status = 'PENDING'`,
      stand.id,
      stand.name,
      stand.owner_id,
      stand.map_x,
      stand.map_y,
      stand.evento_id,
      stand.zone_id,
      stand.creado_por ?? null,
    );
  }

  async markStandSynced(stand: Stand): Promise<void> {
    await this.database.runAsync(
      `UPDATE stands SET sync_status = 'SYNCED'
       WHERE id = ? AND name = ? AND owner_id IS ? AND map_x = ? AND map_y = ?
         AND evento_id = ? AND zone_id IS ? AND creado_por IS ? AND deleted_at IS NULL
         AND sync_status = 'PENDING'`,
      stand.id,
      stand.name,
      stand.owner_id,
      stand.map_x,
      stand.map_y,
      stand.evento_id,
      stand.zone_id,
      stand.creado_por ?? null,
    );
  }

  async markStandDeleted(standId: string, deletedAt: string): Promise<void> {
    await enTransaccion(this.database, async () => {
      await this.database.runAsync(
        `UPDATE stands SET deleted_at = ?, sync_status = 'SYNCED'
         WHERE id = ? AND deleted_at IS NULL`,
        deletedAt,
        standId,
      );
      await this.logros.quitarLogrosDeOrigenBorrado('stand_id', standId, deletedAt);
    });
  }

  async markZoneDeleted(zoneId: string, deletedAt: string): Promise<void> {
    await enTransaccion(this.database, async () => {
      await this.database.runAsync(
        `UPDATE zones SET deleted_at = ?, updated_at = ?, sync_status = 'SYNCED'
         WHERE id = ? AND deleted_at IS NULL`,
        deletedAt,
        deletedAt,
        zoneId,
      );
      await this.database.runAsync(
        `UPDATE stands
         SET zone_id = NULL,
             sync_status = CASE WHEN sync_status = 'PENDING' THEN 'PENDING' ELSE 'SYNCED' END
         WHERE zone_id = ? AND deleted_at IS NULL`,
        zoneId,
      );
      await this.logros.quitarLogrosDeOrigenBorrado('zone_id', zoneId, deletedAt);
    });
  }

  async getZones(eventId?: string | null): Promise<Zone[]> {
    let rows: ZoneRow[];
    if (eventId) {
      rows = await this.database.getAllAsync<ZoneRow>(`
        SELECT id, name, max_capacity, current_capacity, required_role,
               evento_id, map_x, map_y, area_json, creado_por, deleted_at, sync_status
        FROM zones
        WHERE evento_id = ? AND deleted_at IS NULL
        ORDER BY name COLLATE NOCASE
      `, eventId);
    } else {
      rows = await this.database.getAllAsync<ZoneRow>(`
        SELECT id, name, max_capacity, current_capacity, required_role,
               evento_id, map_x, map_y, area_json, creado_por, deleted_at, sync_status
        FROM zones
        WHERE deleted_at IS NULL
        ORDER BY name COLLATE NOCASE
      `);
    }
    return rows.map(parseZoneRow);
  }

  async saveZone(zone: Zone): Promise<void> {
    if (!zone.evento_id) {
      throw new Error('La sala debe pertenecer a un evento.');
    }
    const eventId = zone.evento_id;
    const now = new Date().toISOString();
    await enTransaccion(this.database, async () => {
      const result = await this.database.runAsync(
        `INSERT INTO zones (
           id, name, max_capacity, current_capacity, required_role,
           evento_id, map_x, map_y, area_json, creado_por, updated_at, deleted_at, sync_status
         ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, NULL, 'PENDING')
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           max_capacity = excluded.max_capacity,
           required_role = excluded.required_role,
           evento_id = excluded.evento_id,
           map_x = excluded.map_x,
           map_y = excluded.map_y,
           area_json = excluded.area_json,
           updated_at = excluded.updated_at,
           deleted_at = NULL,
           sync_status = 'PENDING'
         WHERE zones.evento_id IS excluded.evento_id`,
        zone.id,
        zone.name,
        zone.max_capacity,
        zone.required_role ?? null,
        eventId,
        zone.map_x ?? null,
        zone.map_y ?? null,
        serializeArea(zone.area ?? null),
        zone.creado_por ?? null,
        now,
      );
      if (result.changes === 0) {
        throw new Error('No se puede mover una sala existente a otro evento.');
      }

      const activeZones = await this.getZones(eventId);
      const stands = await this.database.getAllAsync<
        Pick<Stand, 'id' | 'evento_id' | 'map_x' | 'map_y' | 'zone_id'>
      >(
        `SELECT id, evento_id, map_x, map_y, zone_id
         FROM stands
         WHERE evento_id = ? AND deleted_at IS NULL`,
        eventId,
      );
      for (const stand of stands) {
        const zoneId = asignarSalaDeStand(stand, activeZones);
        if (zoneId !== stand.zone_id) {
          await this.database.runAsync(
            `UPDATE stands SET zone_id = ?, sync_status = 'PENDING'
             WHERE id = ? AND deleted_at IS NULL`,
            zoneId,
            stand.id,
          );
        }
      }
    });
  }

  async getPendingZones(eventId?: string | null): Promise<Zone[]> {
    if (eventId) {
      const rows = await this.database.getAllAsync<ZoneRow>(`
        SELECT id, name, max_capacity, current_capacity, required_role,
               evento_id, map_x, map_y, area_json, creado_por, deleted_at, sync_status
        FROM zones
        WHERE sync_status = 'PENDING' AND evento_id = ? AND deleted_at IS NULL
        ORDER BY name COLLATE NOCASE
      `, eventId);
      return rows.map(parseZoneRow);
    }

    const rows = await this.database.getAllAsync<ZoneRow>(`
      SELECT id, name, max_capacity, current_capacity, required_role,
             evento_id, map_x, map_y, area_json, creado_por, deleted_at, sync_status
      FROM zones
      WHERE sync_status = 'PENDING' AND deleted_at IS NULL
      ORDER BY name COLLATE NOCASE
    `);
    return rows.map(parseZoneRow);
  }

  async markZoneSynced(zone: Zone): Promise<void> {
    await this.database.runAsync(
      `UPDATE zones SET sync_status = 'SYNCED'
       WHERE id = ? AND name = ? AND max_capacity = ? AND required_role IS ?
         AND evento_id IS ? AND map_x IS ? AND map_y IS ? AND area_json IS ?
         AND sync_status = 'PENDING'`,
      zone.id,
      zone.name,
      zone.max_capacity,
      zone.required_role ?? null,
      zone.evento_id ?? null,
      zone.map_x ?? null,
      zone.map_y ?? null,
      serializeArea(zone.area ?? null),
    );
  }

  async saveAccessLog(accessLog: AccessLog): Promise<void> {
    await this.database.runAsync(
      `INSERT INTO access_logs (id, user_id, zone_id, action, timestamp, updated_at, sync_status)
       VALUES (?, ?, ?, ?, ?, ?, 'synced')
       ON CONFLICT(id) DO UPDATE SET
         user_id = COALESCE(excluded.user_id, access_logs.user_id),
         zone_id = excluded.zone_id,
         action = excluded.action,
         timestamp = excluded.timestamp,
         updated_at = excluded.updated_at,
         sync_status = 'synced'`,
      accessLog.id,
      accessLog.user_id,
      accessLog.zone_id,
      accessLog.action,
      accessLog.timestamp,
      accessLog.timestamp,
    );
  }

  getAccessLogs(): Promise<AccessLog[]> {
    return this.database.getAllAsync<AccessLog>(`
      SELECT id, user_id, zone_id, action, timestamp
      FROM access_logs
      WHERE deleted_at IS NULL
      ORDER BY timestamp IS NULL, timestamp ASC, id ASC
    `);
  }

  async getLastSyncedAt(): Promise<string | null> {
    const row = await this.database.getFirstAsync<SyncStateRow>(
      'SELECT last_synced_at FROM local_sync_state WHERE scope = ?',
      'map',
    );

    return row?.last_synced_at ?? null;
  }

  async recordSuccessfulSync(timestamp = new Date().toISOString()): Promise<void> {
    await this.database.runAsync(
      `INSERT INTO local_sync_state (scope, last_synced_at)
       VALUES ('map', ?)
       ON CONFLICT(scope) DO UPDATE SET last_synced_at = excluded.last_synced_at`,
      timestamp,
    );
  }

  async applyRemoteSnapshot(snapshot: RemoteMapSnapshot, syncedAt: string): Promise<void> {
    await enTransaccion(this.database, async () => {
      for (const user of snapshot.users) {
        await this.guardarUsuario(user);
      }
      // Spec 15 (US-15.7): la lista de cada evento gestionado está completa, así que quien ya no
      // aparece deja de ser miembro en local y la puerta lo rechaza (`NOT_A_MEMBER`).
      for (const { evento_id, miembros } of snapshot.miembros_gestionados ?? []) {
        for (const miembro of miembros) {
          await this.guardarUsuario(miembro);
        }
        await this.database.runAsync(
          `UPDATE users SET evento_id = NULL
           WHERE evento_id = ? AND id NOT IN (SELECT value FROM json_each(?))`,
          evento_id,
          JSON.stringify(miembros.map((miembro) => miembro.id)),
        );
      }

      // Zonas antes que estands: `stands.zone_id` las referencia.
      for (const zone of snapshot.zones) {
        await this.database.runAsync(
          `INSERT INTO zones (
             id, name, max_capacity, current_capacity, required_role,
             evento_id, map_x, map_y, area_json, creado_por, updated_at, deleted_at, sync_status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED')
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             max_capacity = excluded.max_capacity,
             current_capacity = excluded.current_capacity,
             required_role = excluded.required_role,
             evento_id = excluded.evento_id,
             map_x = excluded.map_x,
             map_y = excluded.map_y,
             area_json = excluded.area_json,
             creado_por = excluded.creado_por,
             updated_at = excluded.updated_at,
             deleted_at = excluded.deleted_at,
             sync_status = 'SYNCED'
           WHERE zones.sync_status != 'PENDING'`,
          zone.id,
          zone.name,
          zone.max_capacity,
          zone.current_capacity,
          zone.required_role,
          zone.evento_id ?? null,
          zone.map_x ?? null,
          zone.map_y ?? null,
          serializeArea(zone.area ?? null),
          zone.creado_por ?? null,
          new Date().toISOString(),
          zone.deleted_at ?? null,
        );
      }

      for (const stand of snapshot.stands) {
        await this.database.runAsync(
          `INSERT INTO stands (
             id, name, owner_id, map_x, map_y, evento_id, zone_id, creado_por, deleted_at, sync_status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED')
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             owner_id = excluded.owner_id,
             map_x = excluded.map_x,
             map_y = excluded.map_y,
             evento_id = excluded.evento_id,
             zone_id = excluded.zone_id,
             creado_por = excluded.creado_por,
             deleted_at = excluded.deleted_at,
             sync_status = 'SYNCED'
           WHERE stands.sync_status != 'PENDING'`,
          stand.id,
          stand.name,
          stand.owner_id,
          stand.map_x,
          stand.map_y,
          stand.evento_id,
          stand.zone_id,
          stand.creado_por ?? null,
          stand.deleted_at ?? null,
        );
      }

      // Retos después de los stands que referencian (Spec 13).
      if (snapshot.stand_retos) {
        await this.retos.aplicarRetosRemotos(snapshot.stand_retos);
      }

      // Logros después de los stands y las salas (Spec 12).
      if (snapshot.event_achievements) {
        await this.logros.aplicarRemotos(snapshot.event_achievements);
      }

      // Tramos de premio (Spec 12, TASK-44).
      if (snapshot.prize_tiers) {
        await this.tramos.aplicarRemotos(snapshot.prize_tiers);
      }

      for (const accessLog of snapshot.access_logs) {
        await this.database.runAsync(
          `INSERT INTO access_logs (id, user_id, zone_id, action, timestamp, sync_status)
           VALUES (?, ?, ?, ?, ?, 'synced')
           ON CONFLICT(id) DO UPDATE SET
             user_id = COALESCE(excluded.user_id, access_logs.user_id),
             zone_id = excluded.zone_id,
             action = excluded.action,
             timestamp = excluded.timestamp,
             sync_status = 'synced'`,
          accessLog.id,
          accessLog.user_id,
          accessLog.zone_id,
          accessLog.action,
          accessLog.timestamp,
        );
      }

      await this.database.runAsync(
        `INSERT INTO local_sync_state (scope, last_synced_at)
         VALUES ('map', ?)
         ON CONFLICT(scope) DO UPDATE SET last_synced_at = excluded.last_synced_at`,
        syncedAt,
      );
    });
  }

  /** Guarda a la persona con su rol en el evento. No toca su empresa ni su LinkedIn (Spec 15). */
  private async guardarUsuario(user: MapSyncUser): Promise<void> {
    await this.database.runAsync(
      `INSERT INTO users (id, name, email, role, created_at, evento_id)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         email = excluded.email,
         role = excluded.role,
         created_at = excluded.created_at,
         evento_id = excluded.evento_id`,
      user.id,
      user.name,
      user.email,
      user.role,
      user.created_at,
      user.evento_id ?? null,
    );
  }
}

function serializeArea(area: readonly MapAreaPoint[] | null): string | null {
  return area === null ? null : JSON.stringify(area);
}

function parseZoneRow(row: ZoneRow): Zone {
  return {
    ...row,
    area: parseAreaJson(row.area_json),
  };
}

function parseAreaJson(json: string | null): MapAreaPoint[] | null {
  if (json === null) return null;

  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (error) {
    throw new Error(
      `No se pudo leer el área guardada de una sala (${error instanceof Error ? error.message : String(error)}).`,
    );
  }
  if (
    !Array.isArray(value) ||
    value.some(
      (point: unknown) =>
        typeof point !== 'object' ||
        point === null ||
        !('x' in point) ||
        !('y' in point) ||
        typeof point.x !== 'number' ||
        typeof point.y !== 'number',
    )
  ) {
    throw new Error('El área guardada de una sala tiene un formato inválido.');
  }
  const area = value.map((point: { x: number; y: number }) => ({ x: point.x, y: point.y }));
  const validationError = validarAreaSala(area);
  if (validationError) throw new Error(`El área guardada de una sala no es válida: ${validationError}`);
  return area;
}
