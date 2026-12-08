import type { EtiquetaEstandRemotePort } from '../domain/nfc/syncEtiquetasEstand';
import { supabase } from '../lib/supabase';

/**
 * Adaptador Supabase de las pegatinas de los estands (Spec 16). Usa la RLS de la 0018 (solo quien
 * gestiona el evento) y los índices de la 0018 y la 0021:
 * - asignar: `INSERT … ON CONFLICT (id) DO NOTHING`. No envía `evento_id` (lo fija
 *   `fijar_evento_nfc_tag` con el del estand) ni fechas. Un 23505 por el UID en el evento o por
 *   la pegatina del estand llega como error.
 * - retirar: `UPDATE` de `deleted_at` solo si sigue activa. Si la fila nunca llegó a subirse, no
 *   actualiza nada.
 */
export const supabaseEtiquetasEstandRemote: EtiquetaEstandRemotePort = {
  async insertar(etiqueta) {
    const { error } = await supabase.from('nfc_tags').upsert(
      {
        id: etiqueta.id,
        uid: etiqueta.uid,
        // Spec 17: también las pegatinas de sala (`ZONE_CHECKPOINT`, con `zone_id`).
        ...(etiqueta.tipo === 'SALA'
          ? { type: 'ZONE_CHECKPOINT', zone_id: etiqueta.standId }
          : { type: 'STAND_POINT', stand_id: etiqueta.standId }),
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
