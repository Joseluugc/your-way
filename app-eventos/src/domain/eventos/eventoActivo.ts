import type { PerfilActivo } from '../auth/authTypes';

/** Lo mínimo de un evento para saber si sigue activo (Spec 09b). */
export interface EstadoEvento {
  /** `null` = activo. Solo lo cambia la RPC `finalizar_evento`. */
  finalizado_at: string | null;
  /** Borrado lógico; un evento borrado no cuenta como activo. */
  deleted_at?: string | null;
}

/** Un `ADMIN` tiene como máximo un evento activo: puede crear otro si no le queda ninguno. */
export function puedeCrearEvento(eventosDelAdmin: readonly EstadoEvento[]): boolean {
  return !eventosDelAdmin.some((evento) => evento.finalizado_at === null && !evento.deleted_at);
}

/** Evento activo de un ADMIN (como mucho hay uno), o `null` si no tiene ninguno. */
export function eventoActivoDe<T extends EstadoEvento & { organizador_id: string | null }>(
  eventos: readonly T[],
  organizadorId: string,
): T | null {
  return (
    eventos.find(
      (evento) => evento.organizador_id === organizadorId && evento.finalizado_at === null && !evento.deleted_at,
    ) ?? null
  );
}

/**
 * Eventos que el perfil ve en el selector del mapa (Spec 09b): el suyo como miembro o, en un
 * ADMIN, su evento activo. Como mucho uno; ninguno si aún no se ha descargado.
 */
export function eventosDelPerfil<T extends EstadoEvento & { id: string; organizador_id: string | null }>(
  eventos: readonly T[],
  perfil: PerfilActivo | null,
): T[] {
  if (!perfil) return [];
  if (perfil.rol === 'ADMIN') {
    const activo = eventoActivoDe(eventos, perfil.id);
    return activo ? [activo] : [];
  }
  const eventoId = perfil.evento?.id;
  return eventoId ? eventos.filter((evento) => evento.id === eventoId) : [];
}

/**
 * Eventos de la lista «Eventos programados» del Resumen: los que organiza un ADMIN (activos o
 * finalizados) o el evento del perfil en los demás. La base local guarda también eventos de otras
 * cuentas que han usado el dispositivo: nunca se muestran.
 */
export function eventosGestionados<T extends EstadoEvento & { id: string; organizador_id: string | null }>(
  eventos: readonly T[],
  perfil: PerfilActivo | null,
): T[] {
  if (perfil?.rol === 'ADMIN') {
    return eventos.filter((evento) => evento.organizador_id === perfil.id && !evento.deleted_at);
  }
  return eventosDelPerfil(eventos, perfil);
}

export const AVISO_EVENTO_ACTIVO = 'Finaliza tu evento actual antes de crear otro';

/** El servidor rechazó el evento nuevo porque el ADMIN ya tiene otro activo allí (Spec 09b). */
export const AVISO_EVENTO_ACTIVO_SERVIDOR = 'Ya tienes un evento activo en el servidor';
