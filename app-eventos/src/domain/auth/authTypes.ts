import type { UserRole } from '../map/mapTypes';

/** Rol global (`users.role` en Supabase, Spec 09b). Solo un `ADMIN` crea eventos. */
export type RolGlobal = 'ADMIN' | 'USER';

/**
 * Rol en un evento (`evento_miembros.rol`, Spec 09b). Es el que guarda el `users.role` local
 * y el que usan el mapa, el dashboard y el control de accesos.
 */
export type RolEvento = UserRole;

export const ROLES_GLOBALES: readonly RolGlobal[] = ['ADMIN', 'USER'];
export const ROLES_EVENTO: readonly RolEvento[] = ['STAFF', 'ATTENDEE', 'VIP', 'EXHIBITOR'];

/** Evento al que pertenece el usuario y su rol en él. */
export interface EventoDelPerfil {
  id: string;
  titulo: string;
  rol: RolEvento;
}

/** Perfil del usuario con sesión, guardado en el dispositivo para arrancar sin red. */
export interface PerfilActivo {
  id: string;
  nombre: string;
  email: string;
  rol: RolGlobal;
  /** `null` en un `ADMIN` (no es miembro de su evento) y en un `USER` sin evento. */
  evento: EventoDelPerfil | null;
}

export type TipoErrorAuth =
  | 'credenciales-invalidas'
  | 'email-registrado'
  | 'sin-red'
  | 'sesion-invalida'
  | 'desconocido';

/** Error de autenticación sin tipos de Supabase. */
export class AuthError extends Error {
  readonly tipo: TipoErrorAuth;

  constructor(tipo: TipoErrorAuth, message?: string) {
    super(message ?? tipo);
    this.name = 'AuthError';
    this.tipo = tipo;
  }
}

/** Puerto de autenticación remota. Lo implementa `src/sync/supabaseAuth.ts`. Rechaza con `AuthError`. */
export interface AuthRemotePort {
  iniciarSesion(email: string, password: string): Promise<PerfilActivo>;
  /** Registra una cuenta nueva; el servidor le asigna siempre el rol global USER. */
  registrarse(nombre: string, email: string, password: string): Promise<PerfilActivo>;
  /** Cierra la sesión solo en este dispositivo; no necesita red. */
  cerrarSesion(): Promise<void>;
  /** Valida la sesión contra el servidor y relee la propia fila de `users`. */
  leerPerfil(): Promise<PerfilActivo>;
}
