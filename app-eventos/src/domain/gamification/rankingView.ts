/**
 * Textos del bloque «Stands mejor valorados» (Spec 14b, US-14b.4 y US-14b.7). Lógica pura, sin
 * React Native ni Expo: se testea con Node (`tests/rankingView.test.mjs`).
 */
import type { StandRankingEntry } from './ports.ts';

/** Stands que se ven en el pasaporte antes de «Ver todos». */
export const TOP_RANKING = 3;

export function topRanking(entries: readonly StandRankingEntry[]): StandRankingEntry[] {
  return entries.slice(0, TOP_RANKING);
}

/** Media con un decimal y coma («4,3»); «—» si el stand no tiene valoraciones. */
export function formatearMedia(media: number | null): string {
  if (media === null) return '—';
  return (Math.round(media * 10) / 10).toFixed(1).replace('.', ',');
}

/** «1 valoración», «12 valoraciones». */
export function textoValoraciones(n: number): string {
  return n === 1 ? '1 valoración' : `${n} valoraciones`;
}

function dosDigitos(valor: number): string {
  return String(valor).padStart(2, '0');
}

/** Pie del bloque: «Actualizado a las HH:MM» en hora local, o «Sin sincronizar». */
export function textoActualizacion(iso: string | null): string {
  if (iso === null) return 'Sin sincronizar';
  const fecha = new Date(iso);
  return `Actualizado a las ${dosDigitos(fecha.getHours())}:${dosDigitos(fecha.getMinutes())}`;
}

/** «Posición 1, Estand Café, media 4,3 de 5, 12 valoraciones» o «…, sin valoraciones». */
export function etiquetaAccesibleRanking(entry: StandRankingEntry): string {
  const inicio = `Posición ${entry.position}, ${entry.standName}`;
  if (entry.averageStars === null) return `${inicio}, sin valoraciones`;
  return `${inicio}, media ${formatearMedia(entry.averageStars)} de 5, ${textoValoraciones(entry.ratingCount)}`;
}
