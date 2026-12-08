import type { AccesoRemotePort, AccesoRemoto } from '../domain/b2b/syncAccesos';
import { supabase } from '../lib/supabase';

/**
 * Adaptador Supabase de las entradas y salidas del control de puertas (0022):
 * - subir: `INSERT … ON CONFLICT (id) DO NOTHING`. Nunca envía `updated_at` ni `created_at`.
 * - bajar: RPC `accesos_de_evento`, que solo responde a quien controla las puertas del evento y
 *   da la persona y la hora en UTC, por páginas en el orden `(updated_at, id)`.
 */
export const supabaseAccesosRemote: AccesoRemotePort = {
  async insertar(acceso) {
    const { error } = await supabase.from('access_logs').upsert(
      {
        id: acceso.id,
        user_id: acceso.userId,
        zone_id: acceso.zoneId,
        action: acceso.action,
        timestamp: acceso.timestamp,
      },
      { onConflict: 'id', ignoreDuplicates: true },
    );
    return error;
  },

  async paginaDelEvento(eventoId, desde, limite) {
    const { data, error } = await supabase.rpc('accesos_de_evento', {
      p_evento_id: eventoId,
      p_desde_updated_at: desde?.updatedAt ?? null,
      p_desde_id: desde?.id ?? null,
      p_limite: limite,
    });
    if (error) return { filas: null, error };

    const filas: AccesoRemoto[] = [];
    for (const row of (data ?? []) as unknown[]) {
      const acceso = aAccesoRemoto(row);
      if (!acceso) {
        return { filas: null, error: { message: 'Un registro de acceso remoto no tiene el formato esperado.' } };
      }
      filas.push(acceso);
    }
    return { filas, error: null };
  },
};

function aAccesoRemoto(value: unknown): AccesoRemoto | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    (row.user_id !== null && typeof row.user_id !== 'string') ||
    typeof row.zone_id !== 'string' ||
    (row.action !== 'ENTRY' && row.action !== 'EXIT') ||
    (row.timestamp !== null && typeof row.timestamp !== 'string') ||
    typeof row.updated_at !== 'string'
  ) {
    return null;
  }
  return {
    id: row.id,
    userId: row.user_id,
    zoneId: row.zone_id,
    action: row.action,
    timestamp: row.timestamp,
    updatedAt: row.updated_at,
  };
}
