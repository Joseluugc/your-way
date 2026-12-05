import { useEffect, useState } from 'react';
import { addDatabaseChangeListener } from 'expo-sqlite';
import type { StandRankingEntry } from '../domain/gamification/ports';
import { useAuth } from '../providers/AuthProvider';
import { useGamification } from '../providers/GamificationProvider';

export interface RankingStandsData {
  entradas: StandRankingEntry[];
  /** Hora de la última bajada del ranking; `null` si nunca se ha sincronizado. */
  actualizadoAt: string | null;
}

/** Tablas que cambian el ranking: la caché bajada, mis valoraciones, los stands y la hora. */
const TABLAS_RANKING: ReadonlySet<string> = new Set([
  'ranking_cache',
  'stand_ratings',
  'stands',
  'local_sync_state',
]);

/**
 * Ranking de stands de un evento (Spec 14b, US-14b.4 y US-14b.6) a través de
 * `IRankingProjectionPort`. Sin `eventoIdElegido`, el evento del perfil (pasaporte); el Resumen
 * pasa el suyo, porque el `ADMIN` no es miembro. Nunca usa la red; se recarga al sincronizar o al
 * valorar. `null` mientras carga o sin evento.
 */
export function useStandRanking(eventoIdElegido?: string | null): RankingStandsData | null {
  const { perfil } = useAuth();
  const { ranking } = useGamification();
  const eventoId = eventoIdElegido === undefined ? (perfil?.evento?.id ?? null) : eventoIdElegido;

  const [version, setVersion] = useState(0);
  const [leido, setLeido] = useState<{ eventoId: string; datos: RankingStandsData } | null>(null);

  useEffect(() => {
    if (!eventoId) return;
    let activo = true;
    Promise.all([ranking.getStandRanking(eventoId), ranking.getLastUpdatedAt(eventoId)])
      .then(([entradas, actualizadoAt]) => {
        if (activo) setLeido({ eventoId, datos: { entradas, actualizadoAt } });
      })
      .catch((error: unknown) => console.warn('No se pudo leer el ranking de stands.', error));
    return () => {
      activo = false;
    };
  }, [ranking, eventoId, version]);

  useEffect(() => {
    const subscription = addDatabaseChangeListener(({ tableName }) => {
      if (TABLAS_RANKING.has(tableName)) setVersion((actual) => actual + 1);
    });
    return () => subscription.remove();
  }, []);

  // Sin evento, o con datos de otro evento (tras cambiar de evento), no hay ranking que mostrar.
  return eventoId !== null && leido?.eventoId === eventoId ? leido.datos : null;
}
