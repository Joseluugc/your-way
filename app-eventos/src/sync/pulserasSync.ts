import type { SQLiteDatabase } from 'expo-sqlite';
import { getIdEventoActivoDelOrganizador } from '../database/eventQueries';
import { PulseraRepository } from '../database/PulseraRepository';
import type { PerfilActivo } from '../domain/auth/authTypes';
import {
  bajarPulseras,
  syncPulseras,
  type PulseraAnulada,
  type ResultadoSyncPulseras,
} from '../domain/nfc/syncPulseras';
import { ensureSession } from '../lib/supabase';
import { systemClock } from '../lib/systemAdapters';
import { supabasePulserasRemote } from './supabasePulserasRemote';

export interface ResultadoSyncPulserasCompleto extends ResultadoSyncPulseras {
  /** Pulseras del evento aplicadas en local (0 si no hay evento o si la bajada falló). */
  bajadas: number;
  /** Vinculaciones propias pendientes anuladas al bajar (el UID ya era de otra persona). */
  anuladas: PulseraAnulada[];
}

/** Lo que la sincronización necesita del perfil activo. */
export interface PerfilSync {
  id: string;
  rol: PerfilActivo['rol'];
  /** Evento del que es miembro (`perfil.evento.id`), o `null`. */
  eventoId: string | null;
}

let running: Promise<ResultadoSyncPulserasCompleto | null> | null = null;
let rerun = false;

/**
 * Evento cuyas pulseras se bajan: el del perfil en un miembro y el activo que organiza en un
 * ADMIN (no es miembro, pero la RLS de la 0018 le deja leerlas). `null` si no hay ninguno.
 */
export async function eventoDePulseras(db: SQLiteDatabase, perfil: PerfilSync): Promise<string | null> {
  if (perfil.eventoId) return perfil.eventoId;
  return perfil.rol === 'ADMIN' ? getIdEventoActivoDelOrganizador(db, perfil.id) : null;
}

/**
 * Sincroniza las pulseras (Spec 15): sube las propias pendientes y después baja las del evento
 * activo (cursor `nfc_tags:<evento_id>`). Una ejecución a la vez; si se pide otra mientras
 * corre, se repite al terminar. Sin sesión se omite y devuelve `null`. La bajada no pisa las
 * filas que siguen pendientes; si falla (por ejemplo, sin red) se lanza el error.
 */
export function syncPulserasPendientes(
  db: SQLiteDatabase,
  perfil: PerfilSync,
): Promise<ResultadoSyncPulserasCompleto | null> {
  if (running) {
    rerun = true;
    return running;
  }
  running = (async () => {
    let resultado: ResultadoSyncPulserasCompleto | null = null;
    try {
      do {
        rerun = false;
        if (!(await ensureSession())) return null;
        const local = new PulseraRepository(db);
        const subida = await syncPulseras(perfil.id, {
          local,
          remote: supabasePulserasRemote,
          now: systemClock.now,
        });
        resultado = { ...subida, bajadas: 0, anuladas: [] };
        const eventoId = await eventoDePulseras(db, perfil);
        if (eventoId) {
          const bajada = await bajarPulseras(eventoId, {
            local,
            remote: supabasePulserasRemote,
            now: systemClock.now,
          });
          resultado = { ...resultado, bajadas: bajada.bajadas, anuladas: bajada.anuladas };
        }
      } while (rerun);
      return resultado;
    } finally {
      running = null;
    }
  })();
  return running;
}
