import type { PerfilActivo, RolEvento } from './authTypes';

/** Rutas de pestaña de `src/app/(tabs)/`. */
export type Pestana =
  | 'index'
  | 'mapa'
  | 'puertas'
  | 'miembros'
  | 'pasaporte'
  | 'escaner'
  | 'mi-stand'
  | 'contactos'
  | 'perfil';

/**
 * El ADMIN organizador no es miembro de su evento: no lee pulseras ni guarda contactos. Gestiona
 * los miembros en su propia pestaña. Todos los perfiles con pestañas tienen «Perfil» al final.
 */
const PESTANAS_ORGANIZADOR: readonly Pestana[] = ['index', 'mapa', 'puertas', 'miembros', 'perfil'];
/** Spec 15 (US-15.4): cualquier miembro del evento guarda contactos leyendo pulseras. */
const PESTANAS_STAFF: readonly Pestana[] = ['index', 'mapa', 'puertas', 'contactos', 'perfil'];
const PESTANAS_ASISTENTE: readonly Pestana[] = ['pasaporte', 'escaner', 'mapa', 'contactos', 'perfil'];
/** Spec 13: el EXHIBITOR configura el reto de sus stands en «Mi stand». */
const PESTANAS_EXPOSITOR: readonly Pestana[] = ['pasaporte', 'escaner', 'mapa', 'mi-stand', 'contactos', 'perfil'];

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
 * - `ADMIN`: Resumen, Mapa, Puertas y Miembros. `STAFF` del evento: Resumen, Mapa, Puertas y
 *   Contactos (Spec 15).
 * - `ATTENDEE` y `VIP` del evento: Pasaporte, Escáner, Mapa y Contactos.
 * - Todos los anteriores: Perfil.
 * - `EXHIBITOR` del evento: además, «Mi stand» (Spec 13), tenga o no stands asignados.
 * - `USER` sin evento: ninguna (solo la pantalla "Unirse a un evento").
 */
export function pestanasPorPerfil(perfil: PerfilActivo): readonly Pestana[] {
  if (perfil.rol === 'ADMIN') return PESTANAS_ORGANIZADOR;
  if (perfil.evento === null) return [];
  if (esRolStaff(perfil.evento.rol)) return PESTANAS_STAFF;
  return perfil.evento.rol === 'EXHIBITOR' ? PESTANAS_EXPOSITOR : PESTANAS_ASISTENTE;
}

/**
 * ¿Puede vincular su pulsera (Spec 15, US-15.1)? Los miembros del evento: `STAFF`, `ATTENDEE`,
 * `VIP` y `EXHIBITOR`, una vez unidos por QR o código. El `ADMIN` organizador no es miembro de
 * su evento (su perfil no tiene `evento`), así que no tiene pulsera. Es solo UX: la RLS de
 * `nfc_tags` solo deja insertar la pulsera propia de un miembro activo.
 */
export function puedeVincularPulsera(perfil: PerfilActivo | null): boolean {
  return perfil !== null && perfil.rol !== 'ADMIN' && perfil.evento !== null;
}
