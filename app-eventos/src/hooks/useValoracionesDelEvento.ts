import { useEffect, useState } from 'react';
import { addDatabaseChangeListener, useSQLiteContext } from 'expo-sqlite';
import { GamificationRepository } from '../database/GamificationRepository';
import {
  resumirValoracionesEvento,
  type ResumenValoracionEvento,
} from '../domain/gamification/resumenValoracionEvento';
import { useGamification } from '../providers/GamificationProvider';

export interface ValoracionesDelEventoData {
  resumen: ResumenValoracionEvento;
  /**
   * Hora de la última bajada: la del ranking, porque las `event_ratings` se bajan en la misma
   * sincronización (Spec 14a). `null` si nunca se ha sincronizado.
   */
  actualizadoAt: string | null;
}

/** Tablas que cambian el bloque: las valoraciones bajadas y la hora de la bajada. */
const TABLAS_VALORACION_EVENTO: ReadonlySet<string> = new Set(['event_ratings', 'local_sync_state']);

/**
 * «Valoración del evento» del Resumen (Spec 14b, US-14b.6). Solo lee SQLite: sin conexión
 * muestra lo último bajado. `null` mientras carga o sin evento (`eventoId` solo lo pasa el
 * `ADMIN` organizador).
 */
export function useValoracionesDelEvento(eventoId: string | null): ValoracionesDelEventoData | null {
  const database = useSQLiteContext();
  const { ranking } = useGamification();
  const [version, setVersion] = useState(0);
  const [leido, setLeido] = useState<{ eventoId: string; datos: ValoracionesDelEventoData } | null>(null);

  useEffect(() => {
    if (!eventoId) return;
    let activo = true;
    Promise.all([new GamificationRepository(database).listEventRatings(eventoId), ranking.getLastUpdatedAt(eventoId)])
      .then(([valoraciones, actualizadoAt]) => {
        if (activo) {
          setLeido({ eventoId, datos: { resumen: resumirValoracionesEvento(valoraciones), actualizadoAt } });
        }
      })
      .catch((error: unknown) => console.warn('No se pudieron leer las valoraciones del evento.', error));
    return () => {
      activo = false;
    };
  }, [database, ranking, eventoId, version]);

  useEffect(() => {
    const subscription = addDatabaseChangeListener(({ tableName }) => {
      if (TABLAS_VALORACION_EVENTO.has(tableName)) setVersion((actual) => actual + 1);
    });
    return () => subscription.remove();
  }, []);

  return eventoId !== null && leido?.eventoId === eventoId ? leido.datos : null;
}
