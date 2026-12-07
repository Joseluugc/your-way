import type { PulseraRemotePort } from '../domain/nfc/syncPulseras';
import { supabase } from '../lib/supabase';

/**
 * Adaptador Supabase de `PulseraRemotePort` (Spec 15). Usa directamente la RLS de la 0018:
 * - vincular: `INSERT … ON CONFLICT (id) DO NOTHING` de la pulsera propia. Nunca envía
 *   `created_at` ni `updated_at` (los fija el servidor). Un 23505 por otro índice único
 *   (UID en el evento o una pulsera por miembro) llega como error.
 * - liberar: `UPDATE` de `deleted_at` solo si sigue activa (el trigger `proteger_pulsera` no
 *   deja cambiar una ya liberada). Si la fila nunca llegó a subirse, no actualiza nada.
 */
export const supabasePulserasRemote: PulseraRemotePort = {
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
};
