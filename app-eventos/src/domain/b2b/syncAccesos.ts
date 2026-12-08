/**
 * Sincronización de las entradas y salidas del control de puertas (Spec 05, US-5.2).
 * TypeScript puro: no depende de React Native ni de Expo.
 *
 * En este orden:
 * 1. Sube los registros `pending` de las salas del evento (`INSERT … ON CONFLICT (id) DO NOTHING`,
 *    sin `updated_at`, que fija el servidor). La RLS de la 0022 (`acceso_registrable`) solo deja
 *    al STAFF o al ADMIN organizador registrar a un miembro activo del evento.
 * 2. Baja con la RPC `accesos_de_evento` los registros del evento con la persona, para que este
 *    móvil sepa quién está dentro aunque la entrada se registrara en otra puerta. Incremental con el
 *    cursor `access_logs:<evento_id>` de `local_sync_state`.
 */

import type { AccessAction } from '../map/mapTypes.ts';
import {
  bajarPorPaginas,
  faltaRpcRemota,
  scopeAccesos,
  type CursorBajada,
  type ErrorRemotoSync,
  type PaginaRemota,
} from '../sync/cursorBajada.ts';

/** Registro pendiente de subir, tal y como está en el `access_logs` local. */
export interface AccesoLocal {
  id: string;
  userId: string;
  zoneId: string;
  action: AccessAction;
  /** ISO 8601 en UTC. */
  timestamp: string;
}

/** Registro del evento tal y como lo da `accesos_de_evento`. */
export interface AccesoRemoto {
  id: string;
  /** `null` en los registros sin persona (datos de la demo). */
  userId: string | null;
  zoneId: string;
  action: AccessAction;
  /** ISO 8601 en UTC, o `null` si el registro no tiene hora. */
  timestamp: string | null;
  updatedAt: string;
}

/** Lo implementa `AccessLogRepository`. */
export interface AccesoSyncLocalPort {
  /** Registros activos `pending` de las salas del evento, del más antiguo al más nuevo. */
  pendientes(eventoId: string): Promise<AccesoLocal[]>;
  marcarSincronizado(id: string): Promise<void>;
  /** El servidor nunca lo aceptará: borrado lógico y `synced`. */
  descartar(id: string, ahora: string): Promise<void>;
  cursorGuardado(scope: string): Promise<string | null>;
  /** En una transacción: aplica la página y guarda el cursor. */
  aplicarAccesosRemotos(filas: AccesoRemoto[], scope: string, cursor: string): Promise<void>;
}

/** Lo implementa `sync/supabaseAccesosRemote.ts`. Devuelven el error, no lo lanzan. */
export interface AccesoRemotePort {
  /** `INSERT … ON CONFLICT (id) DO NOTHING`. */
  insertar(acceso: AccesoLocal): Promise<ErrorRemotoSync | null>;
  /** `accesos_de_evento`: registros posteriores a `desde`, ordenados por `(updated_at, id)`. */
  paginaDelEvento(
    eventoId: string,
    desde: CursorBajada | null,
    limite: number,
  ): Promise<PaginaRemota<AccesoRemoto>>;
}

export interface SyncAccesosDeps {
  local: AccesoSyncLocalPort;
  remote: AccesoRemotePort;
  now: () => Date;
  limite?: number;
}

export interface ResultadoSyncAccesos {
  subidos: number;
  /** Rechazados por la RLS (42501) o un CHECK (23514): borrados en local. */
  descartados: number;
  /** Siguen `pending` (red, FK u otro error). */
  pendientes: number;
  bajados: number;
  /** El servidor aún no tiene la RPC `accesos_de_evento` (0022 sin aplicar). */
  omitidaBajada: boolean;
}

const DESCARTABLES = new Set(['42501', '23514']);

/** Qué hacer con un registro cuya subida devolvió `error`. */
export function decisionSubidaAcceso(error: ErrorRemotoSync): 'DESCARTAR' | 'REINTENTAR' {
  // 23503: la sala o la persona aún no están en el servidor; la red: sin código.
  return error.code && DESCARTABLES.has(error.code) ? 'DESCARTAR' : 'REINTENTAR';
}

/**
 * Sube los registros pendientes del evento y baja los de todas sus puertas. Sin red, la subida se
 * detiene y no se intenta la bajada; un error en la bajada se lanza (lo subido queda confirmado).
 */
export async function syncAccesos(eventoId: string, deps: SyncAccesosDeps): Promise<ResultadoSyncAccesos> {
  const resultado: ResultadoSyncAccesos = {
    subidos: 0,
    descartados: 0,
    pendientes: 0,
    bajados: 0,
    omitidaBajada: false,
  };

  let sinRed = false;
  for (const acceso of await deps.local.pendientes(eventoId)) {
    const error = await deps.remote.insertar(acceso);
    if (!error) {
      await deps.local.marcarSincronizado(acceso.id);
      resultado.subidos += 1;
    } else if (decisionSubidaAcceso(error) === 'DESCARTAR') {
      console.warn('[Puertas] Registro de acceso rechazado por el servidor; se descarta.', error);
      await deps.local.descartar(acceso.id, deps.now().toISOString());
      resultado.descartados += 1;
    } else if (!error.code) {
      sinRed = true;
      break; // Sin red: el resto tampoco subiría.
    }
  }
  resultado.pendientes = (await deps.local.pendientes(eventoId)).length;
  if (sinRed) return resultado;

  const scope = scopeAccesos(eventoId);
  const bajada = await bajarPorPaginas({
    cursor: await deps.local.cursorGuardado(scope),
    limite: deps.limite ?? 1000,
    pagina: (desde, limite) => deps.remote.paginaDelEvento(eventoId, desde, limite),
    aplicar: (filas, cursor) => deps.local.aplicarAccesosRemotos(filas, scope, cursor),
  });
  resultado.bajados = bajada.filas;
  if (bajada.error && faltaRpcRemota(bajada.error.code)) {
    resultado.omitidaBajada = true;
  } else if (bajada.error) {
    throw new Error(`No se pudieron bajar las entradas y salidas: ${bajada.error.message}`);
  }
  return resultado;
}
