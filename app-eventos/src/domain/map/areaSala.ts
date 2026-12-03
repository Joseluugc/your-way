import type { Zone } from './mapTypes';

export interface PuntoMapa {
  x: number;
  y: number;
}

const TOLERANCIA = 1e-9;

export function validarAreaSala(area: readonly PuntoMapa[]): string | null {
  if (!Array.isArray(area) || area.length < 3) {
    return 'Dibuja la sala con al menos 3 puntos.';
  }
  if (area.length > 20) {
    return 'La sala no puede tener más de 20 puntos.';
  }
  if (
    area.some(
      ({ x, y }) =>
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        x < 0 ||
        x > 100 ||
        y < 0 ||
        y > 100,
    )
  ) {
    return 'Todos los puntos de la sala deben estar entre 0 y 100.';
  }
  if (area.some((point, index) => samePoint(point, area[(index + 1) % area.length]))) {
    return 'La sala no puede tener puntos consecutivos repetidos.';
  }
  if (hasSelfIntersection(area)) {
    return 'La forma de la sala no puede cruzarse consigo misma.';
  }
  if (Math.abs(signedDoubleArea(area)) <= TOLERANCIA) {
    return 'El área de la sala debe encerrar una superficie válida.';
  }
  return null;
}

export function validarSolapeAreaSala(
  area: readonly PuntoMapa[],
  otrasSalas: readonly Zone[],
  zoneId?: string,
): string | null {
  for (const zone of otrasSalas) {
    if (
      zone.id === zoneId ||
      zone.deleted_at != null ||
      !zone.area ||
      validarAreaSala(zone.area) !== null
    ) {
      continue;
    }
    if (areasSeSolapan(area, zone.area)) {
      return `La sala se solapa con «${zone.name}».`;
    }
  }
  return null;
}

export function areasSeSolapan(
  primera: readonly PuntoMapa[],
  segunda: readonly PuntoMapa[],
): boolean {
  for (let firstIndex = 0; firstIndex < primera.length; firstIndex += 1) {
    const firstNext = (firstIndex + 1) % primera.length;
    for (let secondIndex = 0; secondIndex < segunda.length; secondIndex += 1) {
      const secondNext = (secondIndex + 1) % segunda.length;
      if (
        segmentosSeCruzan(
          primera[firstIndex],
          primera[firstNext],
          segunda[secondIndex],
          segunda[secondNext],
        )
      ) {
        return true;
      }
    }
  }
  return puntoEnArea(primera[0], segunda) || puntoEnArea(segunda[0], primera);
}

export function puntoEnArea(point: PuntoMapa, area: readonly PuntoMapa[]): boolean {
  let dentro = false;
  for (let index = 0, previous = area.length - 1; index < area.length; previous = index, index += 1) {
    const currentPoint = area[index];
    const previousPoint = area[previous];
    if (pointEnSegmento(point, previousPoint, currentPoint)) return true;

    const cruza =
      currentPoint.y > point.y !== previousPoint.y > point.y &&
      point.x <
        ((previousPoint.x - currentPoint.x) * (point.y - currentPoint.y)) /
          (previousPoint.y - currentPoint.y) +
          currentPoint.x;
    if (cruza) dentro = !dentro;
  }
  return dentro;
}

export function calcularCentroideArea(area: readonly PuntoMapa[]): PuntoMapa {
  const doubleArea = signedDoubleArea(area);
  if (Math.abs(doubleArea) <= TOLERANCIA) {
    return area.reduce(
      (centroid, point) => ({ x: centroid.x + point.x / area.length, y: centroid.y + point.y / area.length }),
      { x: 0, y: 0 },
    );
  }

  let x = 0;
  let y = 0;
  for (let index = 0; index < area.length; index += 1) {
    const current = area[index];
    const next = area[(index + 1) % area.length];
    const cross = current.x * next.y - next.x * current.y;
    x += (current.x + next.x) * cross;
    y += (current.y + next.y) * cross;
  }
  return { x: x / (3 * doubleArea), y: y / (3 * doubleArea) };
}

function hasSelfIntersection(area: readonly PuntoMapa[]): boolean {
  for (let firstIndex = 0; firstIndex < area.length; firstIndex += 1) {
    const previous = area[(firstIndex + area.length - 1) % area.length];
    const current = area[firstIndex];
    const next = area[(firstIndex + 1) % area.length];
    if (
      Math.abs(orientacion(previous, current, next)) <= TOLERANCIA &&
      (pointWithinBounds(next, previous, current) ||
        pointWithinBounds(previous, current, next))
    ) {
      return true;
    }

    const firstNext = (firstIndex + 1) % area.length;
    for (let secondIndex = firstIndex + 1; secondIndex < area.length; secondIndex += 1) {
      const secondNext = (secondIndex + 1) % area.length;
      if (firstIndex === secondIndex || firstNext === secondIndex || secondNext === firstIndex) continue;
      if (
        segmentosSeCruzan(
          area[firstIndex],
          area[firstNext],
          area[secondIndex],
          area[secondNext],
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

function signedDoubleArea(area: readonly PuntoMapa[]): number {
  return area.reduce((sum, point, index) => {
    const next = area[(index + 1) % area.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0);
}

function segmentosSeCruzan(
  a: PuntoMapa,
  b: PuntoMapa,
  c: PuntoMapa,
  d: PuntoMapa,
): boolean {
  const abC = orientacion(a, b, c);
  const abD = orientacion(a, b, d);
  const cdA = orientacion(c, d, a);
  const cdB = orientacion(c, d, b);
  if (abC * abD < -TOLERANCIA && cdA * cdB < -TOLERANCIA) return true;
  return (
    (Math.abs(abC) <= TOLERANCIA && pointWithinBounds(c, a, b)) ||
    (Math.abs(abD) <= TOLERANCIA && pointWithinBounds(d, a, b)) ||
    (Math.abs(cdA) <= TOLERANCIA && pointWithinBounds(a, c, d)) ||
    (Math.abs(cdB) <= TOLERANCIA && pointWithinBounds(b, c, d))
  );
}

function orientacion(a: PuntoMapa, b: PuntoMapa, c: PuntoMapa): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function pointEnSegmento(point: PuntoMapa, start: PuntoMapa, end: PuntoMapa): boolean {
  return (
    Math.abs(orientacion(start, end, point)) <= TOLERANCIA &&
    pointWithinBounds(point, start, end)
  );
}

function pointWithinBounds(point: PuntoMapa, start: PuntoMapa, end: PuntoMapa): boolean {
  return (
    point.x >= Math.min(start.x, end.x) - TOLERANCIA &&
    point.x <= Math.max(start.x, end.x) + TOLERANCIA &&
    point.y >= Math.min(start.y, end.y) - TOLERANCIA &&
    point.y <= Math.max(start.y, end.y) + TOLERANCIA
  );
}

function samePoint(first: PuntoMapa, second: PuntoMapa): boolean {
  return (
    Math.abs(first.x - second.x) <= TOLERANCIA &&
    Math.abs(first.y - second.y) <= TOLERANCIA
  );
}
