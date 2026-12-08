import type { AccessLog, OccupancyLevel, Zone, ZoneOccupancy } from './mapTypes';
import { horaAccesoUtc } from '../b2b/accessLog.ts';

// Como texto no se ordenan bien (SQLite y el servidor guardan la hora en UTC sin zona), así que
// se comparan instantes. Las horas ausentes o inválidas van al final.
function timestampValue(timestamp: string | null): number {
  if (!timestamp) {
    return Number.POSITIVE_INFINITY;
  }
  const value = Date.parse(horaAccesoUtc(timestamp));
  return Number.isNaN(value) ? Number.POSITIVE_INFINITY : value;
}

export function calculateZoneOccupancy(zone: Zone, logs: AccessLog[]): ZoneOccupancy {
  const seenLogIds = new Set<string>();
  const zoneLogs: AccessLog[] = [];
  let hasInvalidLogs = false;

  for (const log of logs) {
    if (log.zone_id !== zone.id) {
      continue;
    }
    if (
      typeof log.id !== 'string' ||
      log.id.length === 0 ||
      (log.action !== 'ENTRY' && log.action !== 'EXIT')
    ) {
      hasInvalidLogs = true;
      continue;
    }
    if (seenLogIds.has(log.id)) {
      continue;
    }

    seenLogIds.add(log.id);
    if (log.timestamp !== null && !Number.isFinite(timestampValue(log.timestamp))) {
      hasInvalidLogs = true;
    }
    zoneLogs.push(log);
  }

  zoneLogs.sort((first, second) => {
    const firstTime = timestampValue(first.timestamp);
    const secondTime = timestampValue(second.timestamp);
    if (firstTime !== secondTime) {
      return firstTime < secondTime ? -1 : 1;
    }
    return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
  });

  const currentCapacity = zoneLogs.reduce((capacity, log) => {
    if (log.action === 'ENTRY') {
      return capacity + 1;
    }

    return Math.max(0, capacity - 1);
  }, 0);

  if (
    typeof zone.max_capacity !== 'number' ||
    !Number.isInteger(zone.max_capacity) ||
    zone.max_capacity <= 0 ||
    hasInvalidLogs
  ) {
    return {
      zone,
      current_capacity: currentCapacity,
      occupancy_percentage: null,
      level: 'unavailable',
    };
  }

  const occupancyPercentage = (currentCapacity / zone.max_capacity) * 100;
  const level: OccupancyLevel =
    occupancyPercentage >= 95
      ? 'full'
      : occupancyPercentage >= 70
        ? 'medium'
        : 'available';

  return {
    zone,
    current_capacity: currentCapacity,
    occupancy_percentage: occupancyPercentage,
    level,
  };
}
