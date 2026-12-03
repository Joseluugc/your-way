import type { MapAreaPoint, Stand, UUID, Zone } from './mapTypes';

const EDGE_TOLERANCE = 1e-9;

export function isPointInPolygon(
  point: MapAreaPoint,
  polygon: readonly MapAreaPoint[],
): boolean {
  if (
    polygon.length < 3 ||
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    polygon.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))
  ) {
    return false;
  }

  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const currentPoint = polygon[index];
    const previousPoint = polygon[previous];
    if (pointIsOnSegment(point, previousPoint, currentPoint)) return true;

    const crossesRay =
      currentPoint.y > point.y !== previousPoint.y > point.y &&
      point.x <
        ((previousPoint.x - currentPoint.x) * (point.y - currentPoint.y)) /
          (previousPoint.y - currentPoint.y) +
          currentPoint.x;
    if (crossesRay) inside = !inside;
  }
  return inside;
}

export function asignarSalaDeStand(
  stand: Pick<Stand, 'evento_id' | 'map_x' | 'map_y'>,
  zones: readonly Zone[],
): UUID | null {
  const point = { x: stand.map_x, y: stand.map_y };
  const zone = zones.find(
    (candidate) =>
      candidate.evento_id === stand.evento_id &&
      candidate.deleted_at == null &&
      candidate.area !== null &&
      candidate.area !== undefined &&
      isPointInPolygon(point, candidate.area),
  );
  return zone?.id ?? null;
}

function pointIsOnSegment(
  point: MapAreaPoint,
  start: MapAreaPoint,
  end: MapAreaPoint,
): boolean {
  const cross =
    (end.x - start.x) * (point.y - start.y) -
    (end.y - start.y) * (point.x - start.x);
  if (Math.abs(cross) > EDGE_TOLERANCE) return false;
  return (
    point.x >= Math.min(start.x, end.x) - EDGE_TOLERANCE &&
    point.x <= Math.max(start.x, end.x) + EDGE_TOLERANCE &&
    point.y >= Math.min(start.y, end.y) - EDGE_TOLERANCE &&
    point.y <= Math.max(start.y, end.y) + EDGE_TOLERANCE
  );
}
