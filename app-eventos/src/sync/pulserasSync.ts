import type { SQLiteDatabase } from 'expo-sqlite';
import { PulseraRepository } from '../database/PulseraRepository';
import { syncPulseras, type ResultadoSyncPulseras } from '../domain/nfc/syncPulseras';
import { ensureSession } from '../lib/supabase';
import { systemClock } from '../lib/systemAdapters';
import { supabasePulserasRemote } from './supabasePulserasRemote';

let running: Promise<ResultadoSyncPulseras | null> | null = null;
let rerun = false;

/**
 * Sube las pulseras propias pendientes (Spec 15). Una ejecución a la vez; si se pide otra
 * mientras corre, se repite al terminar. Sin sesión se omite y devuelve `null`.
 */
export function syncPulserasPendientes(
  db: SQLiteDatabase,
  userId: string,
): Promise<ResultadoSyncPulseras | null> {
  if (running) {
    rerun = true;
    return running;
  }
  running = (async () => {
    let resultado: ResultadoSyncPulseras | null = null;
    try {
      do {
        rerun = false;
        if (!(await ensureSession())) return null;
        resultado = await syncPulseras(userId, {
          local: new PulseraRepository(db),
          remote: supabasePulserasRemote,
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
