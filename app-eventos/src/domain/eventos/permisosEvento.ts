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
