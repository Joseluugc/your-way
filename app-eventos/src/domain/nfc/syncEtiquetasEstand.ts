/**
 * Subida de las pegatinas de los estands (Spec 16, US-16.3).
 * TypeScript puro: no depende de React Native ni de Expo.
 *
 * Usa la RLS de la 0018: quien gestiona el evento (`puede_gestionar_evento`) inserta los puntos
 * fijos y los libera con `deleted_at`. Primero las liberaciones y después las asignaciones, para
 * que la nueva no choque con `nfc_tags_punto_por_stand` (0021) mientras la anterior siga activa en
 * el servidor. La bajada va con la de las pulseras (`bajarPulseras`).
 */

import type { EtiquetaEstand, MotivoRechazoEtiquetaEstand } from './etiquetaEstand.ts';
import type { ErrorRemotoPulsera } from './syncPulseras.ts';

/** Lo implementa `EtiquetaEstandRepository`. */
export interface EtiquetaEstandSyncLocalPort {
  /** Pegatinas `pending` del evento (asignaciones y retiradas). */
  pendientes(eventoId: string): Promise<EtiquetaEstand[]>;
  marcarSincronizada(id: string): Promise<void>;
  /** Borrado lógico (si no lo tenía), `synced` y el motivo en `rechazo`. */
  rechazar(id: string, motivo: MotivoRechazoEtiquetaEstand, ahora: string): Promise<void>;
}

/** Lo implementa `sync/supabaseEtiquetasEstandRemote.ts`. Devuelven el error, no lo lanzan. */
export interface EtiquetaEstandRemotePort {
  /** `INSERT … ON CONFLICT (id) DO NOTHING`, sin `evento_id` (lo fija el servidor). */
  insertar(etiqueta: EtiquetaEstand): Promise<ErrorRemotoPulsera | null>;
  /** Fija `deleted_at` si la fila existe y sigue activa; si no existe, no hace nada. */
  liberar(id: string, deletedAt: string): Promise<ErrorRemotoPulsera | null>;
}

export interface SyncEtiquetasEstandDeps {
  local: EtiquetaEstandSyncLocalPort;
  remote: EtiquetaEstandRemotePort;
  now: () => Date;
}

export interface ResultadoSyncEtiquetasEstand {
  subidas: number;
  rechazadas: MotivoRechazoEtiquetaEstand[];
  /** Filas que siguen `pending` (red, FK o error desconocido). */
  pendientes: number;
}

const DESCARTABLES = new Set(['42501', '23514']);

/**
 * Motivo de rechazo de un error remoto, o `null` si hay que reintentar (red, `23503` porque el
 * estand aún no ha subido, u otro). Un 23505 por el estand es «el estand ya tiene otra»; por el
 * UID en el evento, «etiqueta en uso».
 */
export function motivoRechazoEtiqueta(error: ErrorRemotoPulsera): MotivoRechazoEtiquetaEstand | null {
  if (error.code === '23505') {
    if (error.message.includes('nfc_tags_punto_por_stand')) return 'ESTAND_CON_OTRA_ETIQUETA';
    if (error.message.includes('nfc_tags_punto_por_zona')) return 'SALA_CON_OTRA_ETIQUETA';
    return 'ETIQUETA_EN_USO';
  }
  return error.code && DESCARTABLES.has(error.code) ? 'NO_PERMITIDA' : null;
}

/**
 * Sube las pegatinas pendientes del evento. Una retirada que no se puede subir detiene las
 * asignaciones, para no rechazar la nueva solo porque la anterior sigue activa en el servidor.
 */
export async function syncEtiquetasEstand(
  eventoId: string,
  deps: SyncEtiquetasEstandDeps,
): Promise<ResultadoSyncEtiquetasEstand> {
  const resultado: ResultadoSyncEtiquetasEstand = { subidas: 0, rechazadas: [], pendientes: 0 };
  const filas = await deps.local.pendientes(eventoId);
  const retiradas = filas.filter((fila) => fila.deletedAt !== null);
  const asignaciones = filas.filter((fila) => fila.deletedAt === null);

  for (const fila of retiradas) {
    const error = await deps.remote.liberar(fila.id, fila.deletedAt ?? deps.now().toISOString());
    if (!error) {
      await deps.local.marcarSincronizada(fila.id);
      resultado.subidas += 1;
      continue;
    }
    if (error.code && DESCARTABLES.has(error.code)) {
      // Este usuario nunca podrá retirarla: no se bloquea la cola por ella.
      console.warn('[Etiqueta de estand] Retirada rechazada por el servidor; se descarta.', error);
      await deps.local.marcarSincronizada(fila.id);
      continue;
    }
    resultado.pendientes = (await deps.local.pendientes(eventoId)).length;
    return resultado;
  }

  for (const fila of asignaciones) {
    const error = await deps.remote.insertar(fila);
    if (!error) {
      await deps.local.marcarSincronizada(fila.id);
      resultado.subidas += 1;
      continue;
    }
    const motivo = motivoRechazoEtiqueta(error);
    if (motivo) {
      console.warn('[Etiqueta de estand] Asignación rechazada por el servidor.', error);
      await deps.local.rechazar(fila.id, motivo, deps.now().toISOString());
      resultado.rechazadas.push(motivo);
      continue;
    }
    if (!error.code) break; // Sin red: el resto tampoco subiría.
  }
  resultado.pendientes = (await deps.local.pendientes(eventoId)).length;
  return resultado;
}
