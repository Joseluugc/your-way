import type { SQLiteDatabase } from 'expo-sqlite';
import { LeadRepository } from '../database/LeadRepository';
import { syncLeads, type ResultadoSyncLeads } from '../domain/b2b/syncLeads';
import { ensureSession } from '../lib/supabase';
import { systemClock } from '../lib/systemAdapters';
import type { PerfilSync } from './pulserasSync';
import { supabaseLeadsRemote } from './supabaseLeadsRemote';

let running: Promise<ResultadoSyncLeads | null> | null = null;
let rerun = false;

/**
 * Sincroniza los contactos B2B (Spec 15): sube los leads pendientes, baja los propios del evento
 * del perfil (cursor `leads:<evento_id>`) y actualiza sus datos de contacto. Una ejecución a la
 * vez; si se pide otra mientras corre, se repite al terminar. Sin sesión se omite y devuelve
 * `null`. El ADMIN no es miembro de su evento y no captura leads: solo sube los que tuviera.
 */
export function syncLeadsPendientes(
  db: SQLiteDatabase,
  perfil: PerfilSync,
): Promise<ResultadoSyncLeads | null> {
  if (running) {
    rerun = true;
    return running;
  }
  running = (async () => {
    let resultado: ResultadoSyncLeads | null = null;
    try {
      do {
        rerun = false;
        if (!(await ensureSession())) return null;
        resultado = await syncLeads(perfil.id, perfil.eventoId, {
          local: new LeadRepository(db),
          remote: supabaseLeadsRemote,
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
