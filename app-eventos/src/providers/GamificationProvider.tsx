import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type PropsWithChildren,
} from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { GamificationRepository } from '../database/GamificationRepository';
import { RetoRepository } from '../database/RetoRepository';
import { SqliteRankingProjection } from '../database/SqliteRankingProjection';
import { getEventos } from '../database/eventQueries';
import { createEventBus } from '../domain/events/eventBus';
import type { GamificationEventMap } from '../domain/gamification/events';
import type { EventBusPort, EventRating, IRankingProjectionPort } from '../domain/gamification/ports';
import {
  registerGamificationModule,
  type GamificationModuleDeps,
} from '../domain/gamification/registerGamificationModule';
import { submitEventRating, type SubmitEventRatingInput } from '../domain/gamification/submitEventRating';
import {
  submitStandRating,
  type SubmitStandRatingInput,
  type SubmitStandRatingResult,
} from '../domain/gamification/submitStandRating';
import {
  contextoSyncGamification,
  createSyncGamification,
} from '../domain/gamification/syncGamification';
import { useConexion } from '../hooks/useConexion';
import { ensureSession } from '../lib/supabase';
import { cryptoIds, mathRandom, systemClock } from '../lib/systemAdapters';
import { supabaseRatingsRemote } from '../sync/supabaseGamificationRemote';
import { useAuth } from './AuthProvider';

/** Casos de uso expuestos a la UI. Cada historia (US1…US5) añade los suyos. */
export interface GamificationUseCases {
  /**
   * Valora un stand sellado: valoración, +25 XP e insignia en una transacción (Spec 14b).
   * Lanza `RatingError` si no se puede valorar. Al terminar pide la sincronización.
   */
  submitStandRating: (input: SubmitStandRatingInput) => Promise<SubmitStandRatingResult>;
  /**
   * Valora el evento, sin XP (Spec 14b, US-14b.5). Lanza `EventRatingError` si no se puede
   * valorar. Al terminar pide la sincronización.
   */
  submitEventRating: (input: SubmitEventRatingInput) => Promise<EventRating>;
}

interface GamificationContextValue {
  bus: EventBusPort;
  useCases: GamificationUseCases;
  /**
   * Sube las valoraciones pendientes y baja el ranking si hay conexión (Spec 14a). La Spec 14b
   * la llama tras cada valoración. Nunca lanza: un fallo deja las filas con `synced = 0`.
   */
  sincronizarValoraciones: () => void;
  /** Ranking de stands sin red (Spec 14b, US-14b.4): el pasaporte y el Resumen. */
  ranking: IRankingProjectionPort;
}

const GamificationContext = createContext<GamificationContextValue | null>(null);

/**
 * Compone el módulo de Gamificación: crea el bus de eventos, el repositorio SQLite y los
 * adaptadores de sistema, y registra los handlers del módulo mientras está montado.
 * Sincroniza las valoraciones al montar (con perfil) y al recuperar la conexión (Spec 14a).
 * Debe montarse dentro de `SQLiteProvider` y `AuthProvider`.
 */
export function GamificationProvider({ children }: PropsWithChildren) {
  const database = useSQLiteContext();
  const { perfil } = useAuth();
  const online = useConexion();
  const wasOnline = useRef<boolean | null>(null);

  const deps = useMemo<GamificationModuleDeps>(
    () => ({
      bus: createEventBus<GamificationEventMap>(),
      repository: new GamificationRepository(database),
      clock: systemClock,
      random: mathRandom,
      ids: cryptoIds,
    }),
    [database],
  );

  useEffect(() => registerGamificationModule(deps), [deps]);

  // Spec 13 (US-13.4): un reto a medias al cerrar la app queda gastado. Al abrirla, los intentos
  // aún en curso pasan a `ABANDONADO` y se pueden subir. Solo al montar: nunca durante un reto.
  useEffect(() => {
    new RetoRepository(database).cerrarIntentosEnCurso().catch((error: unknown) => {
      console.warn('No se pudieron cerrar los intentos de reto a medias.', error);
    });
  }, [database]);

  const syncGamification = useMemo(
    () =>
      createSyncGamification({
        repository: new GamificationRepository(database),
        remote: supabaseRatingsRemote,
        clock: systemClock,
        ensureSession,
      }),
    [database],
  );

  const lanzarSync = useCallback(() => {
    if (!perfil) return;
    (async () => {
      // El ADMIN no es miembro de su evento: su evento activo sale de los eventos locales.
      const eventos = perfil.rol === 'ADMIN' ? await getEventos(database) : [];
      await syncGamification(contextoSyncGamification(perfil, eventos));
    })().catch((error: unknown) => {
      console.warn('Sincronización de valoraciones fallida; se reintentará más tarde.', error);
    });
  }, [database, perfil, syncGamification]);

  // Al montar y al cambiar de perfil o de evento (login, unirse, abandonar).
  useEffect(() => {
    lanzarSync();
  }, [lanzarSync]);

  useEffect(() => {
    const previous = wasOnline.current;
    wasOnline.current = online;
    // Solo al pasar de desconectado a conectado; el montaje ya sincroniza arriba.
    if (online && previous === false) lanzarSync();
  }, [online, lanzarSync]);

  const sincronizarValoraciones = useCallback(() => {
    if (online) lanzarSync();
  }, [online, lanzarSync]);

  const useCases = useMemo<GamificationUseCases>(
    () => ({
      submitStandRating: async (input) => {
        const result = await submitStandRating(deps, input);
        sincronizarValoraciones();
        return result;
      },
      submitEventRating: async (input) => {
        const rating = await submitEventRating(deps, input);
        sincronizarValoraciones();
        return rating;
      },
    }),
    [deps, sincronizarValoraciones],
  );

  const ranking = useMemo<IRankingProjectionPort>(() => new SqliteRankingProjection(database), [database]);

  const value = useMemo<GamificationContextValue>(
    () => ({ bus: deps.bus, useCases, sincronizarValoraciones, ranking }),
    [deps, useCases, sincronizarValoraciones, ranking],
  );

  return <GamificationContext.Provider value={value}>{children}</GamificationContext.Provider>;
}

export function useGamification(): GamificationContextValue {
  const context = useContext(GamificationContext);
  if (!context) {
    throw new Error('useGamification debe usarse dentro de GamificationProvider.');
  }
  return context;
}
