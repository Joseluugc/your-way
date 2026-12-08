import type { SQLiteDatabase } from 'expo-sqlite';
import { AccessLogRepository } from '../database/AccessLogRepository';
import { syncAccesos, type ResultadoSyncAccesos } from '../domain/b2b/syncAccesos';
import { ensureSession } from '../lib/supabase';
import { systemClock } from '../lib/systemAdapters';
import { supabaseAccesosRemote } from './supabaseAccesosRemote';

let running: Promise<ResultadoSyncAccesos | null> | null = null;
let rerun = false;

/**
 * Sincroniza las entradas y salidas de las puertas del evento (Spec 05, US-5.2): sube las
 * pendientes y baja las registradas en los demás móviles. Va después del mapa, que sube las salas.
 * Una ejecución a la vez; si se pide otra mientras corre, se repite al terminar. Sin sesión se
 * omite y devuelve `null`.
 */
export function syncAccesosPendientes(
  db: SQLiteDatabase,
  eventoId: string,
): Promise<ResultadoSyncAccesos | null> {
  if (running) {
    rerun = true;
    return running;
  }
  running = (async () => {
    let resultado: ResultadoSyncAccesos | null = null;
    try {
      do {
        rerun = false;
        if (!(await ensureSession())) return null;
        resultado = await syncAccesos(eventoId, {
          local: new AccessLogRepository(db),
          remote: supabaseAccesosRemote,
          now: systemClock.now,
        });
      } while (rerun);
      return resultado;
    } finally {
      running = null;
    }
  })();
  return running;
}
