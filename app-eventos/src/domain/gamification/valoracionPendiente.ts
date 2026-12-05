/**
 * Aviso para valorar el evento tras su finalización (Spec 14b, US-14b.5). Lógica pura, sin React
 * Native ni Expo: se testea con Node (`tests/valoracionPendiente.test.mjs`).
 *
 * Cuando el móvil relee el perfil y el asistente pierde su evento sin haberlo abandonado él, se
 * guarda `yourway:valorar-evento` en el `localStorage` de expo-sqlite; `unirse` lo muestra una vez.
 */
import type { PerfilActivo, RolEvento } from '../auth/authTypes.ts';
import { puedeValorarEvento } from './eventRating.ts';

export const CLAVE_VALORAR_EVENTO = 'yourway:valorar-evento';

/** Lo que se guarda en la clave. `rol` es el que tenía en el evento: lo exige `submitEventRating`. */
export interface AvisoValorarEvento {
  eventoId: string;
  titulo: string;
  rol: RolEvento;
}

export interface DebeOfrecerValorarEventoInput {
  previo: PerfilActivo | null;
  nuevo: PerfilActivo;
  /** `true` si lo abandonó él (botón «Abandonar»): entonces no se ofrece. */
  abandonoPropio: boolean;
  /** Ya hay una valoración suya de ese evento en local. */
  yaValorado: boolean;
}

/**
 * `true` si tenía evento y lo ha perdido sin abandonarlo él, con rol `ATTENDEE`, `VIP` o
 * `EXHIBITOR`, y aún no lo ha valorado.
 */
export function debeOfrecerValorarEvento(input: DebeOfrecerValorarEventoInput): boolean {
  const eventoPrevio = input.previo?.evento ?? null;
  if (eventoPrevio === null) return false;
  if (input.nuevo.evento?.id === eventoPrevio.id) return false;
  if (input.abandonoPropio || input.yaValorado) return false;
  return puedeValorarEvento(eventoPrevio.rol);
}

/** Aviso a guardar con el evento que tenía el perfil previo; `null` si no tenía. */
export function avisoDesdePerfil(previo: PerfilActivo | null): AvisoValorarEvento | null {
  const evento = previo?.evento ?? null;
  return evento ? { eventoId: evento.id, titulo: evento.titulo, rol: evento.rol } : null;
}

export function serializarAviso(aviso: AvisoValorarEvento): string {
  return JSON.stringify(aviso);
}

/** Lee la clave guardada; `null` si no hay o está mal formada (p. ej. de una versión anterior). */
export function parsearAviso(texto: string | null): AvisoValorarEvento | null {
  if (!texto) return null;
  try {
    const valor: unknown = JSON.parse(texto);
    if (typeof valor !== 'object' || valor === null) return null;
    const { eventoId, titulo, rol } = valor as Record<string, unknown>;
    if (typeof eventoId !== 'string' || eventoId === '' || typeof titulo !== 'string') return null;
    if (typeof rol !== 'string' || !puedeValorarEvento(rol as RolEvento)) return null;
    return { eventoId, titulo, rol: rol as RolEvento };
  } catch {
    return null;
  }
}
