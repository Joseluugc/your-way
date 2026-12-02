import type { PerfilActivo, RolEvento } from './authTypes';

/** Rutas de pestaña de `src/app/(tabs)/`. */
export type Pestana = 'index' | 'mapa' | 'puertas' | 'pasaporte' | 'escaner';

const PESTANAS_GESTION: readonly Pestana[] = ['index', 'mapa', 'puertas'];
const PESTANAS_ASISTENTE: readonly Pestana[] = ['pasaporte', 'escaner', 'mapa'];

/**
 * ¿Puede editar el evento del perfil (estands, y en las Specs 11 y 12 salas, logros y premios)?
 * Sí el STAFF del evento y el ADMIN organizador, que en el mapa solo ve su evento activo
 * (Spec 09b). Es solo UX: la RLS de INSERT y UPDATE de `stands` no cambia en esta spec.
 */
export function puedeEditarEvento(perfil: PerfilActivo | null): boolean {
  if (!perfil) return false;
  return perfil.rol === 'ADMIN' || esRolStaff(perfil.evento?.rol);
}

function esRolStaff(rol: RolEvento | undefined): boolean {
  return rol === 'STAFF';
}

/**
 * Pestañas visibles según el perfil (Spec 09b). Es solo UX: la autorización real la impone RLS.
 * - `ADMIN` y `STAFF` del evento: Resumen, Mapa y Puertas.
 * - `ATTENDEE`, `VIP` y `EXHIBITOR` del evento: Pasaporte, Escáner y Mapa.
 * - `USER` sin evento: ninguna (solo la pantalla "Unirse a un evento").
 */
export function pestanasPorPerfil(perfil: PerfilActivo): readonly Pestana[] {
  if (perfil.rol === 'ADMIN') return PESTANAS_GESTION;
  if (perfil.evento === null) return [];
  return esRolStaff(perfil.evento.rol) ? PESTANAS_GESTION : PESTANAS_ASISTENTE;
}
