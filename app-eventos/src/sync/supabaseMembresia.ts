import type { RolEvento } from '../domain/auth/authTypes';
import { esRolEvento } from '../domain/auth/sesion';
import {
  parsearResultadoUnion,
  parsearResultadoAbrirEvento,
  type MembresiaRemotePort,
  type MiembroEvento,
  type ResultadoAbrirEvento,
  type ResultadoUnion,
} from '../domain/eventos/membresia';
import { nombreCompleto } from '../domain/auth/perfilUsuario';
import { supabase } from '../lib/supabase';

/**
 * Adaptador de Supabase para `MembresiaRemotePort` (Spec 09b). Unirse, abandonar y finalizar
 * van por RPC (`SECURITY DEFINER`); la lista y el cambio de rol, por `evento_miembros` con RLS.
 * Todas las operaciones necesitan red y sesión: si fallan, lanzan el error.
 */
export class SupabaseMembresia implements MembresiaRemotePort {
  async unirse(codigo: string): Promise<ResultadoUnion> {
    const { data, error } = await supabase.rpc('unirse_a_evento', { p_codigo: codigo });
    if (error) throw error;
    return parsearResultadoUnion(data);
  }

  async abrirEvento(eventoId: string): Promise<ResultadoAbrirEvento> {
    const { data, error } = await supabase.rpc('abrir_evento', { p_evento_id: eventoId });
    if (error) throw error;
    return parsearResultadoAbrirEvento(data);
  }

  async abandonar(): Promise<void> {
    const { error } = await supabase.rpc('abandonar_evento');
    if (error) throw error;
  }

  async finalizarEvento(eventoId: string): Promise<void> {
    const { error } = await supabase.rpc('finalizar_evento', { p_evento_id: eventoId });
    if (error) throw error;
  }

  async listarMiembros(eventoId: string): Promise<MiembroEvento[]> {
    const { data, error } = await supabase
      .from('evento_miembros')
      .select('user_id, rol, users!inner(name, apellidos, email)')
      .eq('evento_id', eventoId)
      .is('deleted_at', null);
    if (error) throw error;

    return (data ?? [])
      .map(aMiembro)
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }

  async cambiarRol(eventoId: string, userId: string, rol: RolEvento): Promise<void> {
    // Si la RLS no deja actualizar (no es el organizador), Supabase no da error: no devuelve filas.
    const { data, error } = await supabase
      .from('evento_miembros')
      .update({ rol })
      .eq('evento_id', eventoId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .select('user_id');
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new Error('No se pudo cambiar el rol: el miembro no existe o no organizas el evento.');
    }
  }
}

function aMiembro(fila: { user_id: unknown; rol: unknown; users: unknown }): MiembroEvento {
  const usuario: unknown = Array.isArray(fila.users) ? fila.users[0] : fila.users;
  const datos = typeof usuario === 'object' && usuario !== null ? (usuario as Record<string, unknown>) : {};
  const nombre = datos.name;
  if (typeof fila.user_id !== 'string' || typeof nombre !== 'string' || !esRolEvento(fila.rol)) {
    throw new Error('La fila de evento_miembros no tiene la forma esperada.');
  }
  return {
    userId: fila.user_id,
    nombre: nombreCompleto(nombre, typeof datos.apellidos === 'string' ? datos.apellidos : null) ?? nombre,
    rol: fila.rol,
    ...(typeof datos.email === 'string' ? { email: datos.email } : {}),
  };
}

/** Instancia única que usan los hooks de la app. */
export const membresiaRemota = new SupabaseMembresia();
