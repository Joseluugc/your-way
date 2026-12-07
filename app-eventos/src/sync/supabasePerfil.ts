import type { DatosPerfil, MiPerfil, PerfilRemotePort } from '../domain/auth/perfilUsuario';
import { esTextoNulable } from './bajadaIncremental';
import { supabase } from '../lib/supabase';

/**
 * Adaptador Supabase del perfil propio (0020). Se lee con la RPC `mi_perfil()`, porque el
 * teléfono no se puede leer de `users` desde la API, y se guarda con un UPDATE de la propia fila
 * (RLS `users_update`; el `CHECK` del teléfono lo vuelve a validar el servidor). Con red.
 */
export const supabasePerfil: PerfilRemotePort = {
  async leer() {
    const { data, error } = await supabase.rpc('mi_perfil');
    if (error) throw error;
    const fila: unknown = Array.isArray(data) ? data[0] : data;
    const perfil = aMiPerfil(fila);
    if (!perfil) throw new Error('La respuesta de mi_perfil no tiene la forma esperada.');
    return perfil;
  },

  async guardar(datos: DatosPerfil, compartirContacto: boolean) {
    const { data: sesion, error: errorSesion } = await supabase.auth.getUser();
    if (errorSesion) throw errorSesion;
    if (!sesion.user) throw new Error('No hay sesión.');
    // Si la RLS no deja actualizar, Supabase no da error: no devuelve filas.
    const { data, error } = await supabase
      .from('users')
      .update({
        name: datos.nombre,
        apellidos: datos.apellidos,
        telefono: datos.telefono,
        compartir_contacto: compartirContacto,
      })
      .eq('id', sesion.user.id)
      .select('id');
    if (error) throw error;
    if (!data || data.length === 0) throw new Error('No se pudo guardar el perfil.');
  },
};

function aMiPerfil(value: unknown): MiPerfil | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.name !== 'string' ||
    typeof row.email !== 'string' ||
    typeof row.compartir_contacto !== 'boolean' ||
    !esTextoNulable(row.apellidos) ||
    !esTextoNulable(row.telefono)
  ) {
    return null;
  }
  return {
    nombre: row.name,
    apellidos: row.apellidos,
    email: row.email,
    telefono: row.telefono,
    compartirContacto: row.compartir_contacto,
  };
}
