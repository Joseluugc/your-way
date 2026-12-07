import type { SQLiteDatabase } from 'expo-sqlite';
import { calculateZoneOccupancy } from '../domain/map/calculateZoneOccupancy.ts';
import type { AccessLog, OccupancyLevel, Zone } from '../domain/map/mapTypes';

export type UserRole = 'ATTENDEE' | 'VIP' | 'STAFF' | 'EXHIBITOR';

export interface RoleCount {
  role: UserRole;
  total: number;
}

export interface StandSummary {
  id: string;
  name: string;
  stampCount: number;
}

export interface ZoneSummary {
  id: string;
  name: string;
  currentCapacity: number;
  maxCapacity: number;
  occupancyPercentage: number | null;
  occupancyLevel: OccupancyLevel;
}

export interface OrganizerDashboardStats {
  totalUsers: number;
  totalLeads: number;
  totalStamps: number;
  totalStands: number;
  usersByRole: RoleCount[];
  stands: StandSummary[];
  zones: ZoneSummary[];
}

interface RoleCountRow {
  role: UserRole;
  total: number;
}

interface StandSummaryRow {
  id: string;
  name: string;
  stamp_count: number;
}

interface CountRow {
  total: number;
}

const USER_ROLES: UserRole[] = ['ATTENDEE', 'VIP', 'STAFF', 'EXHIBITOR'];

/** Resumen vacío: sin evento activo no se muestran datos de otros eventos. */
const EMPTY_STATS: OrganizerDashboardStats = {
  totalUsers: 0,
  totalLeads: 0,
  totalStamps: 0,
  totalStands: 0,
  usersByRole: USER_ROLES.map((role) => ({ role, total: 0 })),
  stands: [],
  zones: [],
};

/**
 * Estadísticas locales del Resumen de un evento. La base local guarda datos de todos los eventos
 * que ha visto el dispositivo, así que todo se filtra por `evento_id` (directo, o con un join con
 * `zones` en los accesos) y sin las filas borradas. Los sellos son los
 * de `user_stamps` del servidor más los pendientes de este móvil (la tabla antigua `stamps` ya no
 * se escribe). Las valoraciones no se leen aquí:
 * el ranking de stands sale de `IRankingProjectionPort` (Spec 14b, US-14b.6).
 */
export class OrganizerDashboardRepository {
  private readonly database: SQLiteDatabase;

  constructor(database: SQLiteDatabase) {
    this.database = database;
  }

  async getStats(eventoId: string | null): Promise<OrganizerDashboardStats> {
    if (!eventoId) return EMPTY_STATS;

    const [roleRows, standRows, zones, accessLogs, leadCount] = await Promise.all([
      this.database.getAllAsync<RoleCountRow>(
        `SELECT role, COUNT(*) AS total
         FROM users
         WHERE evento_id = ?
         GROUP BY role`,
        eventoId,
      ),
      // Sellos por estand: los del servidor (`ranking_cache.stamp_count`, de la RPC `ranking_stands`,
      // que cuenta `user_stamps` de todo el evento) más los de este móvil aún sin subir. Los sellos
      // de otros móviles no se bajan nunca. Sin caché del estand (aún sin sincronizar), los locales.
      this.database.getAllAsync<StandSummaryRow>(
        `SELECT
           stands.id,
           stands.name,
           CASE
             WHEN ranking_cache.stand_id IS NOT NULL
               THEN ranking_cache.stamp_count + COALESCE(locales.pendientes, 0)
             ELSE COALESCE(locales.total, 0)
           END AS stamp_count
         FROM stands
         LEFT JOIN ranking_cache
           ON ranking_cache.evento_id = ? AND ranking_cache.stand_id = stands.id
         LEFT JOIN (
           SELECT stand_id, COUNT(*) AS total, SUM(synced = 0) AS pendientes
           FROM user_stamps
           WHERE evento_id = ?
           GROUP BY stand_id
         ) AS locales ON locales.stand_id = stands.id
         WHERE stands.evento_id = ? AND stands.deleted_at IS NULL
         ORDER BY stands.name COLLATE NOCASE`,
        eventoId,
        eventoId,
        eventoId,
      ),
      this.database.getAllAsync<Zone>(
        `SELECT id, name, max_capacity, current_capacity, required_role,
                evento_id, map_x, map_y
         FROM zones
         WHERE evento_id = ? AND deleted_at IS NULL
         ORDER BY name COLLATE NOCASE`,
        eventoId,
      ),
      this.database.getAllAsync<AccessLog>(
        `SELECT access_logs.id, access_logs.user_id, access_logs.zone_id, access_logs.action,
                access_logs.timestamp
         FROM access_logs
         JOIN zones ON zones.id = access_logs.zone_id
         WHERE zones.evento_id = ? AND access_logs.deleted_at IS NULL
         ORDER BY access_logs.timestamp IS NULL, access_logs.timestamp ASC, access_logs.id ASC`,
        eventoId,
      ),
      this.database.getFirstAsync<CountRow>(
        // Spec 15: el lead lleva su evento (el `users` local no guarda a todos los miembros).
        `SELECT COUNT(*) AS total
         FROM leads
         WHERE evento_id = ? AND deleted_at IS NULL`,
        eventoId,
      ),
    ]);
    const usersByRole = USER_ROLES.map((role) => ({
      role,
      total: roleRows.find((row) => row.role === role)?.total ?? 0,
    }));

    return {
      totalUsers: usersByRole.reduce((total, row) => total + row.total, 0),
      totalLeads: leadCount?.total ?? 0,
      totalStamps: standRows.reduce((total, row) => total + row.stamp_count, 0),
      totalStands: standRows.length,
      usersByRole,
      stands: standRows.map((row) => ({
        id: row.id,
        name: row.name,
        stampCount: row.stamp_count,
      })),
      zones: zones.map((zone) => {
        const occupancy = calculateZoneOccupancy(zone, accessLogs);
        return {
          id: zone.id,
          name: zone.name,
          currentCapacity: occupancy.current_capacity,
          maxCapacity: zone.max_capacity,
          occupancyPercentage: occupancy.occupancy_percentage,
          occupancyLevel: occupancy.level,
        };
      }),
    };
  }
}