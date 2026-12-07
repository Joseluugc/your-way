import type { CursorBajada } from '../domain/sync/cursorBajada';

/**
 * Filtro de PostgREST (`.or(...)`) para las filas posteriores al cursor en el orden
 * `(updated_at, id)`. Las horas y los UUID no llevan comas ni paréntesis; se citan igualmente.
 */
export function filtroDesdeCursor(desde: CursorBajada): string {
  const hora = `"${desde.updatedAt}"`;
  return `updated_at.gt.${hora},and(updated_at.eq.${hora},id.gt.${desde.id})`;
}

export function esTextoNulable(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}
