/**
 * «Valoración del evento» del Resumen (Spec 14b, US-14b.6). Lógica pura, sin React Native ni
 * Expo: se testea con Node (`tests/resumenValoracionEvento.test.mjs`).
 */
import type { EventRating } from './ports.ts';
import type { StarRating } from './events.ts';

export interface ComentarioEvento {
  id: string;
  estrellas: StarRating;
  comentario: string;
  creadoAt: string;
}

export interface ResumenValoracionEvento {
  /** Media de todas las valoraciones; `null` si no hay ninguna. Se muestra con un decimal. */
  media: number | null;
  total: number;
  /** Solo las valoraciones con comentario, de la más reciente a la más antigua. */
  comentarios: ComentarioEvento[];
}

export function resumirValoracionesEvento(ratings: readonly EventRating[]): ResumenValoracionEvento {
  const total = ratings.length;
  const media = total === 0 ? null : ratings.reduce((suma, r) => suma + r.stars, 0) / total;
  const comentarios = ratings
    .filter((r): r is EventRating & { comment: string } => r.comment !== null)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
    .map((r) => ({ id: r.id, estrellas: r.stars, comentario: r.comment, creadoAt: r.created_at }));
  return { media, total, comentarios };
}

function dosDigitos(valor: number): string {
  return String(valor).padStart(2, '0');
}

/** Fecha de un comentario en hora local: «05/12/2026 18:30». */
export function fechaComentario(iso: string): string {
  const fecha = new Date(iso);
  const dia = `${dosDigitos(fecha.getDate())}/${dosDigitos(fecha.getMonth() + 1)}/${fecha.getFullYear()}`;
  return `${dia} ${dosDigitos(fecha.getHours())}:${dosDigitos(fecha.getMinutes())}`;
}
