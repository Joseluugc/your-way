import type { SQLiteDatabase } from 'expo-sqlite';
import { enTransaccion } from './transaccion.ts';
import { shouldApplyRemote } from '../domain/sync/mergeRemoteEvento.ts';
import {
  validarAforoGlobal,
  validarImagenMapa,
  type ImagenMapaSeleccionada,
} from '../domain/eventos/validarEventoMapa.ts';
import { puedeEditarConfiguracionEvento } from '../domain/eventos/permisosEvento.ts';
import type { PerfilActivo } from '../domain/auth/authTypes';
import type { EventMapStoragePort } from './eventMapFileStorage';

export type SyncStatus = 'pending' | 'synced';

/** Campos de negocio de un evento (lo que se crea y lo que se sube a Supabase). */
export type NuevoEvento = {
  id: string;
  titulo: string;
  fecha_inicio: string; // ISO 8601 (UTC)
  fecha_fin: string; // ISO 8601 (UTC)
  ubicacion: string;
  descripcion: string | null;
  /** Spec 09b: código de asistentes y de staff, generados en el móvil (NULL en eventos antiguos). */
  codigo: string | null;
  codigo_staff: string | null;
  /** Spec 09b: ADMIN que creó el evento. */
  organizador_id: string | null;
  aforo_global: number;
};

/**
 * Fila tal como viene de Supabase: `updated_at` lo asigna el servidor. `finalizado_at` (Spec 09b)
 * solo se baja: lo cambia la RPC `finalizar_evento`.
 */
export type RemoteEvento = NuevoEvento & {
  mapa_path: string | null;
  abierto_at: string | null;
  updated_at: string;
  deleted_at: string | null;
  finalizado_at: string | null;
};

export type Evento = RemoteEvento & {
  sync_status: SyncStatus;
  mapa_local_uri: string | null;
  mapa_sync_status: 'none' | 'pending' | 'synced';
  mapa_eliminar_pendiente: 0 | 1;
  aforo_configurado: 0 | 1;
};

export type CambioPlanoEvento =
  | { tipo: 'mantener' }
  | { tipo: 'reemplazar'; imagen: ImagenMapaSeleccionada }
  | { tipo: 'quitar' };

export interface ResultadoEdicionEvento {
  avisoLimpiezaLocal: string | null;
}

const EVENTOS_SCOPE = 'eventos';

const EVENTO_COLUMNS =
  'id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion, codigo, codigo_staff, ' +
  'organizador_id, aforo_global, mapa_path, mapa_local_uri, mapa_sync_status, ' +
  'mapa_eliminar_pendiente, aforo_configurado, ' +
  'abierto_at, finalizado_at, updated_at, deleted_at, sync_status';

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Genera un UUID v4 compatible con la columna `eventos.id UUID` de PostgreSQL,
 * para que los eventos creados offline puedan sincronizarse sin colisiones.
 */
export function generateEventId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof cryptoApi?.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = (Math.random() * 16) | 0;
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

export async function insertEvent(
  db: SQLiteDatabase,
  evento: NuevoEvento,
  image?: ImagenMapaSeleccionada | null,
  mapStorage?: EventMapStoragePort,
): Promise<void> {
  if (new Date(evento.fecha_fin) <= new Date(evento.fecha_inicio)) {
    throw new Error('La fecha de fin debe ser posterior a la de inicio.');
  }
  const capacityError = validarAforoGlobal(evento.aforo_global);
  if (capacityError) throw new Error(capacityError);
  let localImageUri: string | null = null;
  if (image) {
    const imageError = validarImagenMapa(image);
    if (imageError) throw new Error(imageError);
    if (!mapStorage) throw new Error('No está disponible el almacenamiento local del plano.');
    localImageUri = await mapStorage.copyToDocuments(image, evento.id);
    if (!localImageUri.trim() || localImageUri === image.uri) {
      if (localImageUri) await mapStorage.delete(localImageUri);
      throw new Error('No se pudo guardar una copia persistente del plano.');
    }
  }

  try {
    await enTransaccion(db, async () => {
      await db.runAsync(
        `INSERT INTO eventos (
           id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion,
           codigo, codigo_staff, organizador_id, aforo_global, aforo_configurado,
           mapa_path, mapa_local_uri, mapa_sync_status, updated_at, sync_status
         )
         VALUES (
           $id, $titulo, $fechaInicio, $fechaFin, $ubicacion, $descripcion,
           $codigo, $codigoStaff, $organizadorId, $aforoGlobal, 1,
           NULL, $mapaLocalUri, $mapaSyncStatus, $updatedAt, 'pending'
         )`,
        {
          $id: evento.id,
          $titulo: evento.titulo,
          $fechaInicio: evento.fecha_inicio,
          $fechaFin: evento.fecha_fin,
          $ubicacion: evento.ubicacion,
          $descripcion: evento.descripcion,
          $codigo: evento.codigo,
          $codigoStaff: evento.codigo_staff,
          $organizadorId: evento.organizador_id,
          $aforoGlobal: evento.aforo_global,
          $mapaLocalUri: localImageUri,
          $mapaSyncStatus: localImageUri ? 'pending' : 'none',
          $updatedAt: nowIso(),
        },
      );
    });
  } catch (error) {
    if (localImageUri && mapStorage) {
      try {
        await mapStorage.delete(localImageUri);
      } catch (cleanupError) {
        throw new Error(
          `No se pudo guardar el evento (${messageFor(error)}) ni eliminar la copia local del plano (${messageFor(cleanupError)}).`,
        );
      }
    }
    throw error;
  }
}

export async function actualizarConfiguracionEvento(
  db: SQLiteDatabase,
  eventId: string,
  perfil: PerfilActivo | null,
  aforoGlobalInput: unknown,
  cambioPlano: CambioPlanoEvento,
  mapStorage: EventMapStoragePort,
): Promise<ResultadoEdicionEvento> {
  const capacityError = validarAforoGlobal(aforoGlobalInput);
  if (capacityError) throw new Error(capacityError);
  const evento = await db.getFirstAsync<Evento>(
    `SELECT ${EVENTO_COLUMNS} FROM eventos WHERE id = ?`,
    eventId,
  );
  if (!evento) throw new Error('No se encontró el evento que quieres editar.');
  if (!perfil || !puedeEditarConfiguracionEvento(perfil, evento)) {
    throw new Error('Solo el ADMIN organizador puede editar el aforo y el plano de este evento activo.');
  }

  const aforoGlobal = Number(aforoGlobalInput);
  let newLocalUri = evento.mapa_local_uri;
  let mapSyncStatus = evento.mapa_sync_status;
  let deletePending = evento.mapa_eliminar_pendiente;

  if (cambioPlano.tipo === 'mantener' && evento.mapa_eliminar_pendiente === 1) {
    deletePending = 0;
    mapSyncStatus = evento.mapa_path ? 'pending' : 'none';
  } else if (cambioPlano.tipo === 'reemplazar') {
    const imageError = validarImagenMapa(cambioPlano.imagen);
    if (imageError) throw new Error(imageError);
    newLocalUri = await mapStorage.copyToDocuments(cambioPlano.imagen, eventId);
    if (!newLocalUri.trim() || newLocalUri === cambioPlano.imagen.uri) {
      throw new Error('No se pudo guardar una copia persistente del plano.');
    }
    mapSyncStatus = 'pending';
    deletePending = 0;
  } else if (cambioPlano.tipo === 'quitar') {
    newLocalUri = null;
    deletePending = evento.mapa_path || evento.mapa_local_uri ? 1 : 0;
    mapSyncStatus = deletePending ? 'pending' : 'none';
  }

  try {
    await enTransaccion(db, async () => {
      const result = await db.runAsync(
        `UPDATE eventos
         SET aforo_global = ?, aforo_configurado = 1, mapa_local_uri = ?,
             mapa_sync_status = ?, mapa_eliminar_pendiente = ?,
             updated_at = ?, sync_status = 'pending'
         WHERE id = ? AND organizador_id = ?
           AND finalizado_at IS NULL AND deleted_at IS NULL`,
        aforoGlobal,
        newLocalUri,
        mapSyncStatus,
        deletePending,
        nowIso(),
        eventId,
        perfil.id,
      );
      if (result.changes === 0) {
        throw new Error('El evento dejó de estar disponible para edición.');
      }
    });
  } catch (error) {
    if (cambioPlano.tipo === 'reemplazar' && newLocalUri) {
      try {
        await mapStorage.delete(newLocalUri);
      } catch (cleanupError) {
        throw new Error(
          `No se pudieron guardar los cambios (${messageFor(error)}) ni limpiar la copia nueva del plano (${messageFor(cleanupError)}).`,
        );
      }
    }
    throw error;
  }

  let avisoLimpiezaLocal: string | null = null;
  if (
    cambioPlano.tipo !== 'mantener' &&
    evento.mapa_local_uri &&
    evento.mapa_local_uri !== newLocalUri
  ) {
    try {
      await mapStorage.delete(evento.mapa_local_uri);
    } catch (error) {
      avisoLimpiezaLocal =
        `Los cambios se guardaron, pero no se pudo limpiar la copia local anterior (${messageFor(error)}).`;
    }
  }
  return { avisoLimpiezaLocal };
}

/** Eventos de un ADMIN, incluidos los finalizados y borrados (para `puedeCrearEvento`). */
export async function getEventosDelOrganizador(
  db: SQLiteDatabase,
  organizadorId: string,
): Promise<{ finalizado_at: string | null; deleted_at: string | null }[]> {
  return db.getAllAsync(
    'SELECT finalizado_at, deleted_at FROM eventos WHERE organizador_id = ?',
    organizadorId,
  );
}

/**
 * Sustituye los códigos de un evento pendiente que chocaron con los de otro evento en Supabase
 * (error 23505). La fila sigue `pending` y se reintenta en la siguiente sincronización.
 */
export async function reasignarCodigos(
  db: SQLiteDatabase,
  id: string,
  codigos: { codigo: string; codigoStaff: string },
): Promise<void> {
  await db.runAsync(
    `UPDATE eventos SET codigo = ?, codigo_staff = ?, updated_at = ?, sync_status = 'pending'
     WHERE id = ?`,
    codigos.codigo,
    codigos.codigoStaff,
    nowIso(),
    id,
  );
}

/** Devuelve los eventos activos (no borrados) ordenados cronológicamente. */
export async function getEventos(db: SQLiteDatabase): Promise<Evento[]> {
  return db.getAllAsync<Evento>(
    `SELECT ${EVENTO_COLUMNS}
     FROM eventos
     WHERE deleted_at IS NULL
     ORDER BY fecha_inicio ASC`,
  );
}

/** Borrado lógico: el borrado se sincroniza como un cambio más. */
export async function deleteEvent(db: SQLiteDatabase, id: string): Promise<void> {
  const now = nowIso();
  await db.runAsync(
    `UPDATE eventos SET deleted_at = ?, updated_at = ?, sync_status = 'pending' WHERE id = ?`,
    now,
    now,
    id,
  );
}

/**
 * Refleja en local un evento recién finalizado con la RPC `finalizar_evento` (Spec 09b), sin
 * esperar a la bajada. No lo marca `pending`: `finalizado_at` no se sube, y la siguiente
 * sincronización trae el valor del servidor.
 */
export async function marcarEventoFinalizado(
  db: SQLiteDatabase,
  id: string,
  finalizadoAt: string,
): Promise<void> {
  await db.runAsync('UPDATE eventos SET finalizado_at = ? WHERE id = ?', finalizadoAt, id);
}

/** Refleja la apertura confirmada por la RPC; la transición nunca se encola offline. */
export async function marcarEventoAbierto(
  db: SQLiteDatabase,
  id: string,
  abiertoAt: string,
): Promise<void> {
  await db.runAsync(
    'UPDATE eventos SET abierto_at = ? WHERE id = ? AND abierto_at IS NULL',
    abiertoAt,
    id,
  );
}

/** Eventos con cambios locales sin subir, incluidos los borrados. */
export async function getPendingEventos(db: SQLiteDatabase): Promise<Evento[]> {
  return db.getAllAsync<Evento>(
    `SELECT ${EVENTO_COLUMNS} FROM eventos WHERE sync_status = 'pending' ORDER BY updated_at ASC`,
  );
}

/** Planos locales que aún deben subirse al bucket privado. */
export async function getPendingMapUploads(db: SQLiteDatabase): Promise<Evento[]> {
  return db.getAllAsync<Evento>(
    `SELECT ${EVENTO_COLUMNS}
     FROM eventos
     WHERE deleted_at IS NULL
       AND mapa_sync_status = 'pending'
       AND mapa_eliminar_pendiente = 0
       AND mapa_local_uri IS NOT NULL
     ORDER BY updated_at ASC`,
  );
}

export async function getPendingMapRemovals(db: SQLiteDatabase): Promise<Evento[]> {
  return db.getAllAsync<Evento>(
    `SELECT ${EVENTO_COLUMNS}
     FROM eventos
     WHERE deleted_at IS NULL
       AND mapa_sync_status = 'pending'
       AND mapa_eliminar_pendiente = 1
       AND mapa_local_uri IS NULL
     ORDER BY updated_at ASC`,
  );
}

/** Eventos descargados que declaran una ruta remota de plano. */
export async function getRemoteMapEvents(db: SQLiteDatabase): Promise<Evento[]> {
  return db.getAllAsync<Evento>(
    `SELECT ${EVENTO_COLUMNS}
     FROM eventos
     WHERE deleted_at IS NULL AND mapa_path IS NOT NULL
       AND mapa_eliminar_pendiente = 0
     ORDER BY updated_at ASC`,
  );
}

/** Marca una descarga pendiente si la ruta remota aún coincide con la observada. */
export async function markMapDownloadPending(
  db: SQLiteDatabase,
  id: string,
  remotePath: string,
): Promise<void> {
  await db.runAsync(
    `UPDATE eventos
    SET mapa_local_uri = NULL, mapa_sync_status = 'pending', mapa_eliminar_pendiente = 0
     WHERE id = ? AND mapa_path = ?`,
    id,
    remotePath,
  );
}

/** Confirma una subida solo si el evento y el archivo local no cambiaron durante la transferencia. */
export async function markMapUploaded(
  db: SQLiteDatabase,
  id: string,
  updatedAtLeido: string,
  localUri: string,
  remotePath: string,
): Promise<boolean> {
  const result = await db.runAsync(
    `UPDATE eventos
     SET mapa_path = ?, mapa_sync_status = 'synced',
         mapa_eliminar_pendiente = 0,
         sync_status = CASE WHEN updated_at = ? THEN 'synced' ELSE sync_status END
     WHERE id = ? AND updated_at = ? AND mapa_local_uri = ? AND mapa_sync_status = 'pending'`,
    remotePath,
    updatedAtLeido,
    id,
    updatedAtLeido,
    localUri,
  );
  return result.changes > 0;
}

export async function markMapRemoved(
  db: SQLiteDatabase,
  id: string,
  updatedAtLeido: string,
  previousRemotePath: string | null,
): Promise<boolean> {
  const result = await db.runAsync(
    `UPDATE eventos
     SET mapa_path = NULL, mapa_sync_status = 'none', mapa_eliminar_pendiente = 0,
         sync_status = CASE WHEN updated_at = ? THEN 'synced' ELSE sync_status END
     WHERE id = ? AND updated_at = ? AND mapa_path IS ?
       AND mapa_local_uri IS NULL AND mapa_eliminar_pendiente = 1`,
    updatedAtLeido,
    id,
    updatedAtLeido,
    previousRemotePath,
  );
  return result.changes > 0;
}

/** Confirma la copia local solo si el servidor sigue declarando la misma ruta. */
export async function markMapDownloaded(
  db: SQLiteDatabase,
  id: string,
  remotePath: string,
  localUri: string,
): Promise<boolean> {
  const result = await db.runAsync(
    `UPDATE eventos
     SET mapa_local_uri = ?, mapa_sync_status = 'synced', mapa_eliminar_pendiente = 0
     WHERE id = ? AND mapa_path = ?`,
    localUri,
    id,
    remotePath,
  );
  return result.changes > 0;
}

/** Payload de sincronización remoto: los estados de SQLite y updated_at nunca se envían. */
export function toRemoteEventoPayload(evento: Evento) {
  const {
    id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion,
    codigo, codigo_staff, organizador_id, aforo_global, mapa_path, abierto_at, deleted_at,
  } = evento;
  return {
    id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion,
    codigo, codigo_staff, organizador_id, aforo_global, mapa_path, abierto_at, deleted_at,
  };
}

/**
 * Marca un evento como sincronizado solo si no ha cambiado desde que se leyó
 * (mismo `updated_at`) y no hay un plano pendiente. Si cambió durante la subida,
 * o el archivo sigue pendiente, conserva el estado pendiente.
 */
export async function markEventoSynced(
  db: SQLiteDatabase,
  id: string,
  updatedAtLeido: string,
): Promise<void> {
  await db.runAsync(
    `UPDATE eventos
     SET sync_status = 'synced'
     WHERE id = ? AND updated_at = ? AND mapa_sync_status != 'pending'`,
    id,
    updatedAtLeido,
  );
}

/** Aplica filas bajadas de Supabase. Las filas locales pendientes no se sobrescriben. */
export async function applyRemoteEventos(db: SQLiteDatabase, rows: RemoteEvento[]): Promise<void> {
  if (rows.length === 0) return;

  await enTransaccion(db, async () => {
    for (const row of rows) {
      const local = await db.getFirstAsync<{ sync_status: SyncStatus }>(
        'SELECT sync_status FROM eventos WHERE id = ?',
        row.id,
      );
      if (!shouldApplyRemote(local)) continue;

      await db.runAsync(
        `INSERT INTO eventos (
           id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion,
           codigo, codigo_staff, organizador_id, aforo_global, aforo_configurado,
           mapa_path, mapa_local_uri, mapa_sync_status,
           abierto_at, finalizado_at, updated_at, deleted_at, sync_status
         )
         VALUES (
           $id, $titulo, $fechaInicio, $fechaFin, $ubicacion, $descripcion,
           $codigo, $codigoStaff, $organizadorId, $aforoGlobal, 1,
           $mapaPath, NULL, CASE WHEN $mapaPath IS NULL THEN 'none' ELSE 'pending' END,
           $abiertoAt, $finalizadoAt, $updatedAt, $deletedAt, 'synced'
         )
         ON CONFLICT(id) DO UPDATE SET
           titulo = excluded.titulo,
           fecha_inicio = excluded.fecha_inicio,
           fecha_fin = excluded.fecha_fin,
           ubicacion = excluded.ubicacion,
           descripcion = excluded.descripcion,
           codigo = excluded.codigo,
           codigo_staff = excluded.codigo_staff,
           organizador_id = excluded.organizador_id,
           aforo_global = excluded.aforo_global,
           aforo_configurado = 1,
           mapa_local_uri = CASE
             WHEN eventos.mapa_path IS excluded.mapa_path THEN eventos.mapa_local_uri
             ELSE NULL
           END,
           mapa_sync_status = CASE
             WHEN excluded.mapa_path IS NULL
               AND eventos.mapa_local_uri IS NOT NULL
               AND eventos.mapa_sync_status = 'pending' THEN 'pending'
             WHEN excluded.mapa_path IS NULL THEN 'none'
             WHEN eventos.mapa_path IS excluded.mapa_path THEN eventos.mapa_sync_status
             ELSE 'pending'
           END,
           mapa_eliminar_pendiente = 0,
           mapa_path = excluded.mapa_path,
           abierto_at = excluded.abierto_at,
           finalizado_at = excluded.finalizado_at,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at,
           sync_status = 'synced'`,
        {
          $id: row.id,
          $titulo: row.titulo,
          $fechaInicio: row.fecha_inicio,
          $fechaFin: row.fecha_fin,
          $ubicacion: row.ubicacion,
          $descripcion: row.descripcion,
          $codigo: row.codigo,
          $codigoStaff: row.codigo_staff,
          $organizadorId: row.organizador_id,
          $aforoGlobal: row.aforo_global,
          $mapaPath: row.mapa_path,
          $abiertoAt: row.abierto_at,
          $finalizadoAt: row.finalizado_at,
          $updatedAt: row.updated_at,
          $deletedAt: row.deleted_at,
        },
      );
    }

  });
}

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Cursor de bajada: el `updated_at` más alto del servidor ya recibido. */
export async function getEventosCursor(db: SQLiteDatabase): Promise<string | null> {
  const row = await db.getFirstAsync<{ last_synced_at: string | null }>(
    'SELECT last_synced_at FROM local_sync_state WHERE scope = ?',
    EVENTOS_SCOPE,
  );
  return row?.last_synced_at ?? null;
}

/**
 * Olvida el cursor de bajada para volver a bajar todos los eventos visibles (Spec 09b): un
 * evento al que el usuario acaba de unirse puede tener un `updated_at` anterior al cursor.
 */
export async function borrarCursorEventos(db: SQLiteDatabase): Promise<void> {
  await db.runAsync('DELETE FROM local_sync_state WHERE scope = ?', EVENTOS_SCOPE);
}

export async function setEventosCursor(db: SQLiteDatabase, value: string): Promise<void> {
  await db.runAsync(
    `INSERT INTO local_sync_state (scope, last_synced_at)
     VALUES (?, ?)
     ON CONFLICT(scope) DO UPDATE SET last_synced_at = excluded.last_synced_at`,
    EVENTOS_SCOPE,
    value,
  );
}

/** Id del evento activo (sin finalizar ni borrar) que organiza un ADMIN, o `null`. */
export async function getIdEventoActivoDelOrganizador(
  db: SQLiteDatabase,
  organizadorId: string,
): Promise<string | null> {
  const row = await db.getFirstAsync<{ id: string }>(
    `SELECT id FROM eventos
     WHERE organizador_id = ? AND finalizado_at IS NULL AND deleted_at IS NULL
     LIMIT 1`,
    organizadorId,
  );
  return row?.id ?? null;
}
