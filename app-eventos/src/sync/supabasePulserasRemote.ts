import type {
  PulseraBajadaRemotePort,
  PulseraRemota,
  PulseraRemotePort,
} from '../domain/nfc/syncPulseras';
import { supabase } from '../lib/supabase';
import { filtroDesdeCursor, esTextoNulable } from './bajadaIncremental';

/**
 * Adaptador Supabase de las pulseras (Spec 15). Usa directamente la RLS de la 0018:
 * - vincular: `INSERT … ON CONFLICT (id) DO NOTHING` de la pulsera propia. Nunca envía
 *   `created_at` ni `updated_at` (los fija el servidor). Un 23505 por otro índice único
 *   (UID en el evento o una pulsera por miembro) llega como error.
 * - liberar: `UPDATE` de `deleted_at` solo si sigue activa (el trigger `proteger_pulsera` no
 *   deja cambiar una ya liberada). Si la fila nunca llegó a subirse, no actualiza nada.
 * - bajar: las pulseras del evento, también las liberadas, ordenadas por `(updated_at, id)`. La
 *   RLS solo las da a los miembros activos y al organizador.
 */
export const supabasePulserasRemote: PulseraRemotePort & PulseraBajadaRemotePort = {
  async insertar(pulsera) {
    const { error } = await supabase.from('nfc_tags').upsert(
      {
        id: pulsera.id,
        uid: pulsera.uid,
        type: 'USER_WRISTBAND',
        user_id: pulsera.userId,
        evento_id: pulsera.eventoId,
      },
      { onConflict: 'id', ignoreDuplicates: true },
    );
    return error;
  },

  async liberar(id, deletedAt) {
    const { error } = await supabase
      .from('nfc_tags')
      .update({ deleted_at: deletedAt })
      .eq('id', id)
      .is('deleted_at', null);
    return error;
  },

  async paginaDelEvento(eventoId, desde, limite) {
    let query = supabase
      .from('nfc_tags')
      .select('id, uid, user_id, evento_id, created_at, updated_at, deleted_at')
      .eq('evento_id', eventoId)
      .eq('type', 'USER_WRISTBAND')
      .order('updated_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(limite);
    if (desde) query = query.or(filtroDesdeCursor(desde));
    const { data, error } = await query;
    if (error) return { filas: null, error };

    const filas: PulseraRemota[] = [];
    for (const row of (data ?? []) as unknown[]) {
      const pulsera = aPulseraRemota(row);
      if (!pulsera) {
        return { filas: null, error: { message: 'Una pulsera remota no tiene el formato esperado.' } };
      }
      filas.push(pulsera);
    }
    return { filas, error: null };
  },
};

function aPulseraRemota(value: unknown): PulseraRemota | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    typeof row.uid !== 'string' ||
    typeof row.user_id !== 'string' ||
    typeof row.evento_id !== 'string' ||
    typeof row.created_at !== 'string' ||
    typeof row.updated_at !== 'string' ||
    !esTextoNulable(row.deleted_at)
  ) {
    return null;
  }
  return {
    id: row.id,
    uid: row.uid,
    userId: row.user_id,
    eventoId: row.evento_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}
