import type { SQLiteDatabase } from 'expo-sqlite';
import {
  applyRemoteEventos,
  getEventosCursor,
  getPendingEventos,
  markEventoSynced,
  reasignarCodigos,
  setEventosCursor,
  toRemoteEventoPayload,
  type RemoteEvento,
} from '../database/eventQueries';
import { generarCodigosEvento } from '../domain/eventos/codigoEvento';
import { bytesAleatorios } from '../lib/bytesAleatorios';
import { ensureSession, supabase } from '../lib/supabase';
import { syncEventMaps, type EventMapSyncPorts } from './eventMapsSync';

const PAGE_SIZE = 1000;
// Un solo literal: supabase-js infiere el tipo de las filas a partir de él.
const REMOTE_COLUMNS =
  'id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion, codigo, codigo_staff, organizador_id, aforo_global, mapa_path, abierto_at, finalizado_at, updated_at, deleted_at';

/** Índice de Supabase que limita a un evento activo por ADMIN (Spec 09b). */
const INDICE_UN_ACTIVO_POR_ADMIN = 'eventos_un_activo_por_admin';

export interface ResultadoSyncEventos {
  /**
   * Algún evento pendiente sigue sin subir porque el ADMIN ya tiene otro activo en Supabase
   * (Spec 09b). El dashboard lo avisa.
   */
  conflictoEventoActivo: boolean;
}

let running: Promise<ResultadoSyncEventos> | null = null;
let rerun = false;

/**
 * Sincroniza `eventos` con Supabase: sesión, subida de pendientes y bajada incremental.
 * Solo hay una ejecución a la vez; si se pide otra mientras corre, se repite al terminar.
 * Sin sesión se omite sin error. Si falla, las filas locales siguen `pending` y el error se propaga.
 */
export function syncEventos(
  db: SQLiteDatabase,
  mapSyncPorts?: EventMapSyncPorts,
): Promise<ResultadoSyncEventos> {
  if (running) {
    rerun = true;
    return running;
  }

  running = (async () => {
    let resultado: ResultadoSyncEventos = { conflictoEventoActivo: false };
    try {
      do {
        rerun = false;
        // Sin sesión (Spec 08) no se sube ni se baja nada: las filas siguen `pending`.
        if (!(await ensureSession())) return resultado;

        // La bajada inicial no depende de que una cola local sea válida o esté autorizada.
        await downloadChanges(db);

        let adminId: string | null = null;
        try {
          adminId = await obtenerAdminAutenticado();
          if (adminId) resultado = await uploadPending(db, adminId);
        } catch (error) {
          console.warn('No se pudieron subir algunos eventos; la descarga remota sí se completó.', error);
        }

        try {
          await syncEventMaps(db, mapSyncPorts, adminId);
        } catch (error) {
          // Un plano local no autorizado o un fallo de Storage no debe impedir el pull del mapa
          // que realiza useMapData después de sincronizar eventos.
          console.warn('No se pudieron sincronizar algunos planos; se mantienen en local.', error);
        }
      } while (rerun);
      return resultado;
    } finally {
      running = null;
    }
  })();

  return running;
}

/**
 * Sube cada evento pendiente por separado, para que un conflicto de uno no bloquee al resto.
 * Ante un 23505 (Spec 09b):
 * - por `eventos_un_activo_por_admin`: la fila sigue `pending` y se avisa en el dashboard;
 * - por un código repetido: se asignan códigos nuevos y la fila sigue `pending` hasta la
 *   siguiente sincronización.
 * Cualquier otro error se propaga y deja pendientes las filas que falten.
 */
async function uploadPending(db: SQLiteDatabase, adminId: string): Promise<ResultadoSyncEventos> {
  let conflictoEventoActivo = false;

  for (const evento of await getPendingEventos(db)) {
    // Los eventos demo y los cambios de otras cuentas no pertenecen a la sesión actual.
    // Solo un ADMIN puede crear/editar su propio evento (la RLS sigue siendo la autoridad final).
    if (evento.organizador_id !== adminId) continue;

    try {
      const { error } = await supabase
        .from('eventos')
        .upsert([toRemoteEventoPayload(evento)], { onConflict: 'id' });

      if (!error) {
        await markEventoSynced(db, evento.id, evento.updated_at);
      } else if (!esClaveDuplicada(error)) {
        console.warn(`No se pudo subir el evento ${evento.id}; se conserva pendiente.`, error);
      } else if (error.message.includes(INDICE_UN_ACTIVO_POR_ADMIN)) {
        conflictoEventoActivo = true;
      } else {
        await reasignarCodigos(db, evento.id, generarCodigosEvento(bytesAleatorios));
      }
    } catch (error) {
      console.warn(`No se pudo subir el evento ${evento.id}; se conserva pendiente.`, error);
    }
  }

  return { conflictoEventoActivo };
}

async function obtenerAdminAutenticado(): Promise<string | null> {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!data.user) return null;

  const { data: esAdmin, error: roleError } = await supabase.rpc('is_admin');
  if (roleError) throw roleError;
  return esAdmin === true ? data.user.id : null;
}

function esClaveDuplicada(error: { code?: string }): boolean {
  return error.code === '23505';
}

async function downloadChanges(db: SQLiteDatabase): Promise<void> {
  let cursor = await getEventosCursor(db);

  for (;;) {
    let query = supabase
      .from('eventos')
      .select(REMOTE_COLUMNS)
      .order('updated_at', { ascending: true })
      .limit(PAGE_SIZE);
    if (cursor) query = query.gt('updated_at', cursor);

    const { data, error } = await query;
    if (error) throw error;

    const rows = (data ?? []) as RemoteEvento[];
    if (rows.length === 0) return;

    await applyRemoteEventos(db, rows);
    cursor = rows[rows.length - 1].updated_at;
    await setEventosCursor(db, cursor);

    if (rows.length < PAGE_SIZE) return;
  }
}
