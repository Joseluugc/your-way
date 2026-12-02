import type { SQLiteDatabase } from 'expo-sqlite';
import {
  applyRemoteEventos,
  getEventosCursor,
  getPendingEventos,
  markEventoSynced,
  reasignarCodigos,
  setEventosCursor,
  type Evento,
  type RemoteEvento,
} from '../database/eventQueries';
import { generarCodigosEvento } from '../domain/eventos/codigoEvento';
import { bytesAleatorios } from '../lib/bytesAleatorios';
import { ensureSession, supabase } from '../lib/supabase';

const PAGE_SIZE = 1000;
// Un solo literal: supabase-js infiere el tipo de las filas a partir de él.
const REMOTE_COLUMNS =
  'id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion, codigo, codigo_staff, organizador_id, aforo_global, mapa_path, finalizado_at, updated_at, deleted_at';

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
export function syncEventos(db: SQLiteDatabase): Promise<ResultadoSyncEventos> {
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
        resultado = await uploadPending(db);
        await downloadChanges(db);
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
async function uploadPending(db: SQLiteDatabase): Promise<ResultadoSyncEventos> {
  let conflictoEventoActivo = false;

  for (const evento of await getPendingEventos(db)) {
    const { error } = await supabase.from('eventos').upsert([aFilaRemota(evento)], { onConflict: 'id' });

    if (!error) {
      await markEventoSynced(db, evento.id, evento.updated_at);
    } else if (!esClaveDuplicada(error)) {
      throw error;
    } else if (error.message.includes(INDICE_UN_ACTIVO_POR_ADMIN)) {
      conflictoEventoActivo = true;
    } else {
      await reasignarCodigos(db, evento.id, generarCodigosEvento(bytesAleatorios));
    }
  }

  return { conflictoEventoActivo };
}

/**
 * Columnas que se suben. `updated_at` lo asigna el trigger del servidor, `sync_status` es solo
 * local y `finalizado_at` solo lo cambia la RPC `finalizar_evento`.
 */
function aFilaRemota(evento: Evento) {
  const {
    id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion,
    codigo, codigo_staff, organizador_id, aforo_global, mapa_path, deleted_at,
  } = evento;
  return {
    id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion,
    codigo, codigo_staff, organizador_id, aforo_global, mapa_path, deleted_at,
  };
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
