import type { SQLiteDatabase } from 'expo-sqlite';
import { calculateZoneOccupancy } from '../domain/map/calculateZoneOccupancy';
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
  averageRating: number | null;
  ratingCount: number;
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
  average_rating: number | null;
  rating_count: number;
}

interface CountRow {
  total: number;
}

const USER_ROLES: UserRole[] = ['ATTENDEE', 'VIP', 'STAFF', 'EXHIBITOR'];

export class OrganizerDashboardRepository {
  constructor(private readonly database: SQLiteDatabase) {}

  async getStats(): Promise<OrganizerDashboardStats> {
    const [roleRows, standRows, zones, accessLogs, leadCount, stampCount] = await Promise.all([
      this.database.getAllAsync<RoleCountRow>(`
        SELECT role, COUNT(*) AS total
        FROM users
        GROUP BY role
      `),
      this.database.getAllAsync<StandSummaryRow>(`
        SELECT
          stands.id,
          stands.name,
          COALESCE(stamp_counts.total, 0) AS stamp_count,
          rating_counts.average_rating,
          COALESCE(rating_counts.total, 0) AS rating_count
        FROM stands
        LEFT JOIN (
          SELECT stand_id, COUNT(*) AS total
          FROM stamps
          WHERE stand_id IS NOT NULL
          GROUP BY stand_id
        ) AS stamp_counts ON stamp_counts.stand_id = stands.id
        LEFT JOIN (
          SELECT stand_id, AVG(score) AS average_rating, COUNT(score) AS total
          FROM ratings
          WHERE stand_id IS NOT NULL
          GROUP BY stand_id
        ) AS rating_counts ON rating_counts.stand_id = stands.id
        ORDER BY stands.name COLLATE NOCASE
      `),
      this.database.getAllAsync<Zone>(`
        SELECT id, name, max_capacity, current_capacity, required_role,
               evento_id, map_x, map_y
        FROM zones
        ORDER BY name COLLATE NOCASE
      `),
      this.database.getAllAsync<AccessLog>(`
        SELECT id, user_id, zone_id, action, timestamp
        FROM access_logs
        ORDER BY timestamp IS NULL, timestamp ASC, id ASC
      `),
      this.database.getFirstAsync<CountRow>('SELECT COUNT(*) AS total FROM leads'),
      this.database.getFirstAsync<CountRow>('SELECT COUNT(*) AS total FROM stamps'),
    ]);

    const usersByRole = USER_ROLES.map((role) => ({
      role,
      total: roleRows.find((row) => row.role === role)?.total ?? 0,
    }));

    return {
      totalUsers: usersByRole.reduce((total, row) => total + row.total, 0),
      totalLeads: leadCount?.total ?? 0,
      totalStamps: stampCount?.total ?? 0,
      totalStands: standRows.length,
      usersByRole,
      stands: standRows.map((row) => ({
        id: row.id,
        name: row.name,
        stampCount: row.stamp_count,
        averageRating: row.average_rating,
        ratingCount: row.rating_count,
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