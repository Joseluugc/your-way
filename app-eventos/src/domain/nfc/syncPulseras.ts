/**
 * Sincronización de las pulseras (Spec 15, US-15.1 a US-15.3 y US-15.7).
 * TypeScript puro: no depende de React Native ni de Expo.
 *
 * Subida (`syncPulseras`): usa la RLS de la migración remota 0018: cada persona inserta su propia
 * pulsera (`user_id = auth.uid()`, miembro activo del evento) y la libera con `deleted_at`. Primero
 * se suben las liberaciones y después las vinculaciones, para que la nueva no choque con el índice
 * `nfc_tags_pulsera_por_miembro` mientras la anterior siga activa en el servidor.
 *
 * Bajada (`bajarPulseras`): las pulseras y las pegatinas de los estands (Spec 16) del evento
 * activo, también las liberadas, de forma incremental con el cursor `nfc_tags:<evento_id>` de
 * `local_sync_state`.
 */

import {
  bajarPorPaginas,
  faltaEsquemaRemoto,
  scopePulseras,
  type CursorBajada,
  type PaginaRemota,
} from '../sync/cursorBajada.ts';
import type { MotivoRechazoPulsera, PulseraPropia } from './vincularPulsera.ts';

/** Error de PostgREST: `code` es el SQLSTATE de Postgres (vacío si falló la red). */
export interface ErrorRemotoPulsera {
  code?: string;
  message: string;
}

/** Lo implementa `PulseraRepository`. */
export interface PulseraSyncLocalPort {
  /** Filas `pending` de la persona, de cualquier evento. */
  pendientes(userId: string): Promise<PulseraPropia[]>;
  marcarSincronizada(id: string): Promise<void>;
  /** Borrado lógico (si no lo tenía), `synced` y el motivo en `rechazo`. */
  rechazar(id: string, motivo: MotivoRechazoPulsera, ahora: string): Promise<void>;
}

/** Lo implementa `sync/supabasePulserasRemote.ts`. Devuelven el error, no lo lanzan. */
export interface PulseraRemotePort {
  /** `INSERT … ON CONFLICT (id) DO NOTHING`: repetirlo no duplica nada. */
  insertar(pulsera: PulseraPropia): Promise<ErrorRemotoPulsera | null>;
  /** Fija `deleted_at` si la fila existe y sigue activa; si no existe, no hace nada. */
  liberar(id: string, deletedAt: string): Promise<ErrorRemotoPulsera | null>;
}

export interface SyncPulserasDeps {
  local: PulseraSyncLocalPort;
  remote: PulseraRemotePort;
  now: () => Date;
}

export interface ResultadoSyncPulseras {
  subidas: number;
  rechazadas: MotivoRechazoPulsera[];
  /** Filas que siguen `pending` (error de red, FK o desconocido). */
  pendientes: number;
}

const DESCARTABLES = new Set(['42501', '23514']);

/**
 * Motivo de rechazo de un error remoto, o `null` si hay que reintentar (red, FK u otro).
 * Un 23505 por el UID en el evento es «pulsera de otro»; por el miembro, «otra pulsera activa».
 */
export function motivoRechazo(error: ErrorRemotoPulsera): MotivoRechazoPulsera | null {
  if (error.code === '23505') {
    return error.message.includes('nfc_tags_pulsera_por_miembro')
      ? 'OTRA_PULSERA_ACTIVA'
      : 'PULSERA_DE_OTRO';
  }
  return error.code && DESCARTABLES.has(error.code) ? 'NO_PERMITIDA' : null;
}

/**
 * Sube las pulseras pendientes de `userId`. Una liberación que no se puede subir detiene las
 * vinculaciones, para no rechazar una pulsera nueva solo porque la anterior sigue activa.
 */
export async function syncPulseras(
  userId: string,
  deps: SyncPulserasDeps,
): Promise<ResultadoSyncPulseras> {
  const resultado: ResultadoSyncPulseras = { subidas: 0, rechazadas: [], pendientes: 0 };
  const filas = await deps.local.pendientes(userId);
  const liberaciones = filas.filter((fila) => fila.deletedAt !== null);
  const vinculaciones = filas.filter((fila) => fila.deletedAt === null);

  for (const fila of liberaciones) {
    const error = await deps.remote.liberar(fila.id, fila.deletedAt ?? deps.now().toISOString());
    if (!error) {
      await deps.local.marcarSincronizada(fila.id);
      resultado.subidas += 1;
      continue;
    }
    if (error.code && DESCARTABLES.has(error.code)) {
      // Nunca podrá liberarla este usuario: no se bloquea la cola por ella.
      console.warn('[Pulsera] Liberación rechazada por el servidor; se descarta.', error);
      await deps.local.marcarSincronizada(fila.id);
      continue;
    }
    resultado.pendientes = (await deps.local.pendientes(userId)).length;
    return resultado;
  }

  for (const fila of vinculaciones) {
    const error = await deps.remote.insertar(fila);
    if (!error) {
      await deps.local.marcarSincronizada(fila.id);
      resultado.subidas += 1;
      continue;
    }
    const motivo = motivoRechazo(error);
    if (motivo) {
      console.warn('[Pulsera] Vinculación rechazada por el servidor.', error);
      await deps.local.rechazar(fila.id, motivo, deps.now().toISOString());
      resultado.rechazadas.push(motivo);
      continue;
    }
    if (!error.code) break; // Sin red: el resto tampoco subiría.
  }
  resultado.pendientes = (await deps.local.pendientes(userId)).length;
  return resultado;
}

// ── Bajada ──────────────────────────────────────────────────────────────

/**
 * Etiqueta del evento tal y como llega del servidor, activa o liberada: la pulsera de cualquier
 * miembro, la pegatina de un estand (Spec 16) o la de una sala (Spec 17).
 */
export type EtiquetaRemota = {
  id: string;
  uid: string;
  eventoId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
} & (
  | { type: 'USER_WRISTBAND'; userId: string; standId: null; zoneId?: null }
  | { type: 'STAND_POINT'; userId: null; standId: string; zoneId?: null }
  | { type: 'ZONE_CHECKPOINT'; userId: null; standId: null; zoneId: string }
);

/** Pulsera propia pendiente que la bajada ha anulado porque el servidor ya da ese UID a otra fila. */
export interface PulseraAnulada {
  id: string;
  motivo: MotivoRechazoPulsera;
}

/** Lo implementa `PulseraRepository`. */
export interface PulseraBajadaLocalPort {
  /** Valor guardado en `local_sync_state` para el scope, o `null`. */
  cursorGuardado(scope: string): Promise<string | null>;
  /**
   * En una transacción: aplica la página (primero las liberadas y después las activas, para no
   * chocar con los índices únicos locales), anula las filas locales que contradicen al servidor y
   * guarda el cursor. No pisa filas `pending`. Devuelve las pulseras propias pendientes anuladas.
   * Lanza (sin aplicar nada) si una pegatina activa es de un estand que aún no está en el móvil:
   * la siguiente sincronización, tras bajar el mapa, la vuelve a pedir.
   */
  aplicarEtiquetasRemotas(
    filas: EtiquetaRemota[],
    scope: string,
    cursor: string,
    ahora: string,
  ): Promise<PulseraAnulada[]>;
}

/** Lo implementa `sync/supabasePulserasRemote.ts`. Devuelve el error, no lo lanza. */
export interface PulseraBajadaRemotePort {
  /** Pulseras y pegatinas de estand del evento posteriores a `desde`, ordenadas por `(updated_at, id)`. */
  paginaDelEvento(
    eventoId: string,
    desde: CursorBajada | null,
    limite: number,
  ): Promise<PaginaRemota<EtiquetaRemota>>;
}

export interface BajarPulserasDeps {
  local: PulseraBajadaLocalPort;
  remote: PulseraBajadaRemotePort;
  now: () => Date;
  /** Filas por página (1000 por defecto, el máximo de PostgREST). */
  limite?: number;
}

export interface ResultadoBajadaPulseras {
  bajadas: number;
  /** Pulseras propias pendientes que la bajada ha anulado (con su motivo en `rechazo`). */
  anuladas: PulseraAnulada[];
  /** `true` si el servidor aún no tiene `nfc_tags.evento_id` (migración 0018 sin aplicar). */
  omitida: boolean;
}

/**
 * Baja las pulseras y las pegatinas de los estands del evento desde el último cursor. Un error de red o del servidor detiene la
 * bajada (lo ya aplicado se conserva) y se lanza; si falta el esquema remoto, se omite.
 */
export async function bajarPulseras(
  eventoId: string,
  deps: BajarPulserasDeps,
): Promise<ResultadoBajadaPulseras> {
  const scope = scopePulseras(eventoId);
  const anuladas: PulseraAnulada[] = [];
  const { filas, error } = await bajarPorPaginas({
    cursor: await deps.local.cursorGuardado(scope),
    limite: deps.limite ?? 1000,
    pagina: (desde, limite) => deps.remote.paginaDelEvento(eventoId, desde, limite),
    aplicar: async (pagina, cursor) => {
      const ahora = deps.now().toISOString();
      anuladas.push(...(await deps.local.aplicarEtiquetasRemotas(pagina, scope, cursor, ahora)));
    },
  });
  if (error && faltaEsquemaRemoto(error.code)) {
    return { bajadas: filas, anuladas, omitida: true };
  }
  if (error) {
    throw new Error(`No se pudieron bajar las pulseras del evento: ${error.message}`);
  }
  return { bajadas: filas, anuladas, omitida: false };
}
