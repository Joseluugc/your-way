import type { PerfilActivo } from '../auth/authTypes';

export interface EventoEditable {
  organizador_id: string | null;
  finalizado_at: string | null;
  deleted_at: string | null;
}

export function puedeEditarConfiguracionEvento(
  perfil: Pick<PerfilActivo, 'id' | 'rol'> | null,
  evento: EventoEditable,
): boolean {
  return Boolean(
    perfil?.rol === 'ADMIN' &&
    perfil.id === evento.organizador_id &&
    evento.finalizado_at === null &&
    evento.deleted_at === null,
  );
}

/**
 * `STAFF` del evento o `ADMIN` organizador, con el evento sin finalizar ni borrar. Mismo criterio
 * que `puede_gestionar_evento` en Supabase (Spec 12): crear stands, salas, logros y tramos de
 * premio, y entregar premios. Solo UX: la autorización real es RLS.
 */
export function puedeGestionarEvento(
  perfil: Pick<PerfilActivo, 'id' | 'rol' | 'evento'> | null,
  evento: EventoEditable & { id: string },
): boolean {
  if (!perfil || evento.finalizado_at !== null || evento.deleted_at !== null) return false;
  if (perfil.rol === 'ADMIN') return perfil.id === evento.organizador_id;
  return perfil.evento?.rol === 'STAFF' && perfil.evento.id === evento.id;
}
