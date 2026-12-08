import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type PropsWithChildren,
} from 'react';
import { addDatabaseChangeListener, useSQLiteContext } from 'expo-sqlite';
import { GamificationRepository } from '../database/GamificationRepository';
import { RetoRepository } from '../database/RetoRepository';
import { SqliteRankingProjection } from '../database/SqliteRankingProjection';
import { getEventos } from '../database/eventQueries';
import { createEventBus } from '../domain/events/eventBus';
import type { GamificationEventMap } from '../domain/gamification/events';
import {
  anunciarLogrosConseguidos,
  reconciliarLogrosDeSellos,
} from '../domain/gamification/logrosConseguidos';
import { anunciarRecompensas, TITULO_RECOMPENSA } from '../domain/gamification/recompensas';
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
import { playHaptic } from '../lib/haptics';
import { ensureSession } from '../lib/supabase';
import { cryptoIds, mathRandom, systemClock } from '../lib/systemAdapters';
import { supabaseRatingsRemote } from '../sync/supabaseGamificationRemote';
import { useAuth } from './AuthProvider';

/** Casos de uso expuestos a la UI. Cada historia (US1…US5) añade los suyos. */
export interface GamificationUseCases {
  /**
   * Valora un stand sellado: valoración e insignia en una transacción (Spec 14b).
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
   * Sube lo pendiente (sellos, valoraciones, intentos de reto y logros) y baja el ranking si hay
   * conexión. Se llama tras cada sello (Spec 12: el premio de salida cuenta los sellos del
   * servidor) y tras cada valoración. Nunca lanza: un fallo deja las filas con `synced = 0`.
   */
  sincronizar: () => void;
  /** Ranking de stands sin red (Spec 14b, US-14b.4): el pasaporte y el Resumen. */
  ranking: IRankingProjectionPort;
}

const GamificationContext = createContext<GamificationContextValue | null>(null);

/**
 * Compone el módulo de Gamificación: crea el bus de eventos, el repositorio SQLite y los
 * adaptadores de sistema, y registra los handlers del módulo mientras está montado.
 * Sincroniza la gamificación al montar (con perfil) y al recuperar la conexión (Spec 14a).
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

  // Consumidor de `HapticFeedbackRequested` (p. ej. un logro conseguido, Spec 12): vibración de
  // éxito. El texto en pantalla y el anuncio al lector de pantalla los da quien lo publica.
  // `STAMP_SUCCESS` no vibra aquí: la pantalla que sella ya vibra (Spec 13, US-13.7).
  useEffect(
    () =>
      deps.bus.subscribe('HapticFeedbackRequested', ({ kind }) => {
        if (kind === 'STAMP_SUCCESS') return;
        void playHaptic('success');
      }),
    [deps],
  );

  // Spec 13 (US-13.4): un reto a medias al cerrar la app queda gastado. Al abrirla, los intentos
  // aún en curso pasan a `ABANDONADO` y se pueden subir. Solo al montar: nunca durante un reto.
  useEffect(() => {
    new RetoRepository(database).cerrarIntentosEnCurso().catch((error: unknown) => {
      console.warn('No se pudieron cerrar los intentos de reto a medias.', error);
    });
  }, [database]);

  // Spec 17: los logros de estand que faltan a partir de los sellos guardados (un logro creado
  // después del sello, o que llegó con el mapa después). Al montar, al cambiar de evento y cuando
  // cambian los logros o los sellos; con un pequeño retraso para no cruzarse con la transacción
  // del sello y de una en una. Solo para miembros del evento: el ADMIN no sella.
  const userIdMiembro = perfil && perfil.rol !== 'ADMIN' && perfil.evento ? perfil.id : null;
  const eventoIdMiembro = userIdMiembro ? (perfil?.evento?.id ?? null) : null;
  useEffect(() => {
    if (!userIdMiembro || !eventoIdMiembro) return;
    const repositorio = new GamificationRepository(database);
    let activo = true;
    let enCurso = false;
    let repetir = false;
    let temporizador: ReturnType<typeof setTimeout> | null = null;

    const reconciliar = async () => {
      if (enCurso) {
        repetir = true;
        return;
      }
      enCurso = true;
      try {
        do {
          repetir = false;
          const nuevos = await reconciliarLogrosDeSellos(
            { repository: repositorio, ids: deps.ids },
            { userId: userIdMiembro, eventoId: eventoIdMiembro, ahora: deps.clock.now().toISOString() },
          );
          if (activo && nuevos.length > 0) {
            anunciarLogrosConseguidos(deps.bus, deps.clock, nuevos);
            anunciarRecompensas(
              deps.bus,
              deps.clock,
              nuevos.map((logro) => ({ tipo: 'LOGRO', titulo: TITULO_RECOMPENSA.LOGRO, detalle: logro.nombre })),
            );
          }
        } while (activo && repetir);
      } catch (error: unknown) {
        console.warn('No se pudieron comprobar los logros de los estands sellados.', error);
      } finally {
        enCurso = false;
      }
    };
    const programar = () => {
      if (temporizador) clearTimeout(temporizador);
      temporizador = setTimeout(() => void reconciliar(), 300);
    };

    programar();
    const subscription = addDatabaseChangeListener(({ tableName }) => {
      if (tableName === 'user_stamps' || tableName === 'event_achievements') programar();
    });
    return () => {
      activo = false;
      if (temporizador) clearTimeout(temporizador);
      subscription.remove();
    };
  }, [database, deps, userIdMiembro, eventoIdMiembro]);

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
      console.warn('Sincronización de gamificación fallida; se reintentará más tarde.', error);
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

  const sincronizar = useCallback(() => {
    if (online) lanzarSync();
  }, [online, lanzarSync]);

  const useCases = useMemo<GamificationUseCases>(
    () => ({
      submitStandRating: async (input) => {
        const result = await submitStandRating(deps, input);
        sincronizar();
        return result;
      },
      submitEventRating: async (input) => {
        const rating = await submitEventRating(deps, input);
        sincronizar();
        return rating;
      },
    }),
    [deps, sincronizar],
  );

  const ranking = useMemo<IRankingProjectionPort>(() => new SqliteRankingProjection(database), [database]);

  const value = useMemo<GamificationContextValue>(
    () => ({ bus: deps.bus, useCases, sincronizar, ranking }),
    [deps, useCases, sincronizar, ranking],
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
