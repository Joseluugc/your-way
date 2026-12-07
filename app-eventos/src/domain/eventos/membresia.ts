import type { RolEvento } from '../auth/authTypes';
import { esRolEvento } from '../auth/sesion.ts';

/** Resultado de la RPC `unirse_a_evento` (Spec 09b). */
export type ResultadoUnion =
  | { resultado: 'unido' | 'ya_miembro'; eventoId: string; titulo: string; rol: RolEvento }
  | { resultado: 'aforo_completo'; codigo: 'EVENTO_AFORO_COMPLETO' }
  | { resultado: 'no_existe' | 'finalizado' | 'en_otro_evento' | 'es_admin' | 'en_preparacion' };

export type ResultadoAbrirEvento =
  | { resultado: 'abierto' | 'ya_abierto'; abiertoAt: string }
  | { resultado: 'finalizado' | 'no_autorizado' | 'no_existe' };

export interface MiembroEvento {
  userId: string;
  /** Nombre y apellidos (`nombreCompleto`). */
  nombre: string;
  rol: RolEvento;
  /** Para guardar al expositor en el `users` local al asignarlo a un stand (Spec 13). */
  email?: string;
}

/**
 * Pertenencia a eventos. Lo implementa `src/sync/supabaseMembresia.ts`.
 * Todas las operaciones requieren sesión y red: nada se encola.
 */
export interface MembresiaRemotePort {
  unirse(codigo: string): Promise<ResultadoUnion>;
  abrirEvento(eventoId: string): Promise<ResultadoAbrirEvento>;
  abandonar(): Promise<void>;
  finalizarEvento(eventoId: string): Promise<void>;
  listarMiembros(eventoId: string): Promise<MiembroEvento[]>;
  cambiarRol(eventoId: string, userId: string, rol: RolEvento): Promise<void>;
}

const RESULTADOS_SIN_EVENTO = [
  'no_existe',
  'finalizado',
  'en_otro_evento',
  'es_admin',
  'en_preparacion',
] as const;

/**
 * Lee el `jsonb` que devuelve la RPC `unirse_a_evento` (`resultado`, `evento_id`, `titulo`,
 * `rol`). Lanza un error si no tiene la forma esperada.
 */
export function parsearResultadoUnion(valor: unknown): ResultadoUnion {
  if (typeof valor === 'object' && valor !== null) {
    const { resultado, evento_id, titulo, rol, codigo } = valor as Record<string, unknown>;
    if (
      (resultado === 'unido' || resultado === 'ya_miembro') &&
      typeof evento_id === 'string' &&
      typeof titulo === 'string' &&
      esRolEvento(rol)
    ) {
      return { resultado, eventoId: evento_id, titulo, rol };
    }
    if (resultado === 'aforo_completo' && codigo === 'EVENTO_AFORO_COMPLETO') {
      return { resultado, codigo: 'EVENTO_AFORO_COMPLETO' };
    }
    const sinEvento = RESULTADOS_SIN_EVENTO.find((posible) => posible === resultado);
    if (sinEvento) return { resultado: sinEvento };
  }
  throw new Error('La respuesta de unirse_a_evento no tiene la forma esperada.');
}

export function parsearResultadoAbrirEvento(valor: unknown): ResultadoAbrirEvento {
  if (typeof valor === 'object' && valor !== null) {
    const { resultado, abierto_at: abiertoAt } = valor as Record<string, unknown>;
    if (
      (resultado === 'abierto' || resultado === 'ya_abierto') &&
      typeof abiertoAt === 'string' &&
      Number.isFinite(Date.parse(abiertoAt))
    ) {
      return { resultado, abiertoAt };
    }
    if (resultado === 'finalizado' || resultado === 'no_autorizado' || resultado === 'no_existe') {
      return { resultado };
    }
  }
  throw new Error('La respuesta de abrir_evento no tiene la forma esperada.');
}

/** Mensaje que ve el usuario tras intentar unirse. */
export function mensajeResultadoUnion(resultado: ResultadoUnion): string {
  switch (resultado.resultado) {
    case 'unido':
      return resultado.rol === 'STAFF'
        ? `Te has unido a «${resultado.titulo}» como staff`
        : `Te has unido a «${resultado.titulo}»`;
    case 'ya_miembro':
      return `Ya eres miembro de «${resultado.titulo}»`;
    case 'en_otro_evento':
      return 'Ya perteneces a otro evento. Abandónalo para unirte a este';
    case 'es_admin':
      return 'Los administradores no se unen a eventos';
    case 'finalizado':
      return 'Este evento ha finalizado';
    case 'no_existe':
      return 'No existe ningún evento con ese código';
    case 'aforo_completo':
      return MENSAJE_EVENTO_AFORO_COMPLETO;
    case 'en_preparacion':
      return MENSAJE_EVENTO_EN_PREPARACION;
  }
}

/** Mensajes que se muestran antes de llamar a Supabase. */
export const MENSAJE_CODIGO_INVALIDO = 'El código tiene 6 letras o números';
export const MENSAJE_QR_AJENO = 'Este QR no es de un evento de Your Way';
export const MENSAJE_SIN_PERMISO_CAMARA = 'Sin permiso de cámara. Escribe el código del evento.';
export const MENSAJE_SIN_RED_UNIRSE = 'Necesitas conexión para unirte a un evento';
export const MENSAJE_SIN_RED_MIEMBROS = 'Necesitas conexión para gestionar miembros';
export const MENSAJE_SIN_RED_FINALIZAR = 'Necesitas conexión para finalizar el evento';
export const MENSAJE_SIN_RED_ABRIR_EVENTO = 'Necesitas conexión para abrir el evento';
export const MENSAJE_SIN_RED_ABANDONAR = 'Necesitas conexión para abandonar el evento';
export const MENSAJE_EVENTO_AFORO_COMPLETO =
  'Este evento ha alcanzado su aforo máximo y no admite nuevas incorporaciones';
export const MENSAJE_EVENTO_EN_PREPARACION = 'El evento aún se está preparando';
export const MENSAJE_ERROR_MEMBRESIA = 'No se pudo completar la operación. Inténtalo de nuevo.';

/** Minúsculas y sin tildes, para buscar «jose» y encontrar «José». */
function normalizarBusqueda(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/**
 * Miembros cuyo nombre, apellidos o correo contienen todas las palabras buscadas, sin distinguir
 * mayúsculas ni tildes. Sin texto, todos.
 */
export function filtrarMiembros(miembros: readonly MiembroEvento[], busqueda: string): MiembroEvento[] {
  const palabras = normalizarBusqueda(busqueda).split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return [...miembros];
  return miembros.filter((miembro) => {
    const texto = normalizarBusqueda(`${miembro.nombre} ${miembro.email ?? ''}`);
    return palabras.every((palabra) => texto.includes(palabra));
  });
}
