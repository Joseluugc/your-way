import {
  parsearConsultaPremio,
  parsearResultadoEntrega,
  type ConsultaPremio,
  type PremiosRemotePort,
  type ResultadoEntregaPremio,
} from '../domain/gamification/premios';
import { supabase } from '../lib/supabase';

/**
 * Adaptador de Supabase para `PremiosRemotePort` (Spec 12, TASK-44). `consultar_premio` y
 * `entregar_premio` son RPC `SECURITY DEFINER` que calculan el porcentaje en el servidor.
 * Necesitan red y sesión: si fallan, lanzan el error y no se encola nada.
 */
export const premiosRemotos: PremiosRemotePort = {
  async consultar(eventoId, userId): Promise<ConsultaPremio> {
    const { data, error } = await supabase.rpc('consultar_premio', {
      p_evento_id: eventoId,
      p_user_id: userId,
    });
    if (error) throw error;
    return parsearConsultaPremio(data);
  },

  async entregar(eventoId, userId): Promise<ResultadoEntregaPremio> {
    const { data, error } = await supabase.rpc('entregar_premio', {
      p_evento_id: eventoId,
      p_user_id: userId,
    });
    if (error) throw error;
    return parsearResultadoEntrega(data);
  },
};
