import type { SQLiteDatabase } from 'expo-sqlite';
import { EtiquetaEstandRepository } from '../database/EtiquetaEstandRepository';
import {
  syncEtiquetasEstand,
  type ResultadoSyncEtiquetasEstand,
} from '../domain/nfc/syncEtiquetasEstand';
import { ensureSession } from '../lib/supabase';
import { systemClock } from '../lib/systemAdapters';
import { supabaseEtiquetasEstandRemote } from './supabaseEtiquetasEstandRemote';

let running: Promise<ResultadoSyncEtiquetasEstand | null> | null = null;
let rerun = false;

/**
 * Sube las pegatinas de los estands pendientes del evento (Spec 16). Va después de la subida del
 * mapa: una pegatina de un estand que aún no está en el servidor (`23503`) sigue pendiente. Una
 * ejecución a la vez; si se pide otra mientras corre, se repite al terminar. Sin sesión se omite.
 */
export function syncEtiquetasEstandPendientes(
  db: SQLiteDatabase,
  eventoId: string,
): Promise<ResultadoSyncEtiquetasEstand | null> {
  if (running) {
    rerun = true;
    return running;
  }
  running = (async () => {
    let resultado: ResultadoSyncEtiquetasEstand | null = null;
    try {
      do {
        rerun = false;
        if (!(await ensureSession())) return null;
        resultado = await syncEtiquetasEstand(eventoId, {
          local: new EtiquetaEstandRepository(db),
          remote: supabaseEtiquetasEstandRemote,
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
