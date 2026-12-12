import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { useNetworkState } from 'expo-network';
import { syncEventos } from '../sync/eventosSync';
import { syncLeadsPendientes } from '../sync/leadsSync';
import { syncPulserasPendientes } from '../sync/pulserasSync';
import { syncEtiquetasEstandPendientes } from '../sync/etiquetasEstandSync';
import { syncAccesosPendientes } from '../sync/accesosSync';
import { pestanasPorPerfil } from '../domain/auth/roles';
import { getEventos } from '../database/eventQueries';
import { MapRepository } from '../database/MapRepository';
import { eventoActivoDe } from '../domain/eventos/eventoActivo';
import { syncMapAndOccupancy } from '../domain/map/syncMapAndOccupancy';
import { SupabaseMapDataSource } from '../sync/supabaseMapDataSource';
import { ensureSession } from '../lib/supabase';
import { useAuth } from './AuthProvider';

interface SyncContextValue {
  /** Lanza una sincronización. Nunca lanza errores: un fallo deja los eventos `pending`. */
  requestSync: () => void;
  /** Hora local de la última sincronización correcta (solo en memoria). */
  lastSyncedAt: Date | null;
  /**
   * La última sincronización no pudo subir un evento porque el ADMIN ya tiene otro activo en
   * Supabase (Spec 09b). El evento sigue `pending`.
   */
  conflictoEventoActivo: boolean;
  /**
   * Hora local de la última sincronización de pulseras y pegatinas de estand (Specs 15 y 16), para
   * que «Mi pulsera» y la ficha del estand relean su estado (pendiente, confirmada o rechazada).
   */
  pulserasSyncedAt: Date | null;
  /** Hora local de la última sincronización de contactos B2B (Spec 15), para releer la lista. */
  contactosSyncedAt: Date | null;
  /**
   * Contactos que la última sincronización descartó porque el servidor no pudo verificarlos
   * (RLS o `CHECK`; Spec 15, US-15.5). Ya están borrados en local.
   */
  contactosDescartados: number;
}

const SyncContext = createContext<SyncContextValue | null>(null);

/**
 * Dispara la sincronización de `eventos`, la del mapa, la subida de las pegatinas de los estands
 * (Spec 16), las entradas y salidas de las puertas (solo en el móvil de quien las controla), la de
 * las pulseras (subida de las propias y bajada de pulseras y pegatinas del evento) y la de los
 * contactos B2B (Spec 15) al tener sesión (al abrir la app o tras el login) y al recuperar la
 * conexión. Sin sesión, se omiten. Debe montarse dentro de `AuthProvider`.
 */
export function SyncProvider({ children }: PropsWithChildren) {
  const database = useSQLiteContext();
  const { estado, perfil } = useAuth();
  const userId = perfil?.id ?? null;
  const rolGlobal = perfil?.rol ?? null;
  const eventoId = perfil?.evento?.id ?? null;
  // Mismo criterio que la pestaña Puertas: STAFF del evento y ADMIN organizador.
  const controlaPuertas = perfil !== null && pestanasPorPerfil(perfil).includes('puertas');
  const networkState = useNetworkState();
  const online = networkState.isConnected === true && networkState.isInternetReachable !== false;
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [conflictoEventoActivo, setConflictoEventoActivo] = useState(false);
  const [pulserasSyncedAt, setPulserasSyncedAt] = useState<Date | null>(null);
  const [contactosSyncedAt, setContactosSyncedAt] = useState<Date | null>(null);
  const [contactosDescartados, setContactosDescartados] = useState(0);
  const wasOnline = useRef<boolean | null>(null);
  const onlineRef = useRef(online);

  const requestSync = useCallback(() => {
    const perfilSync = userId && rolGlobal ? { id: userId, rol: rolGlobal, eventoId } : null;

    void (async () => {
      try {
        const resultado = await syncEventos(database);
        setLastSyncedAt(new Date());
        setConflictoEventoActivo(resultado.conflictoEventoActivo);

        if (onlineRef.current && userId && (await ensureSession())) {
          const eventId = eventoId ?? (
            rolGlobal === 'ADMIN'
              ? eventoActivoDe(await getEventos(database), userId)?.id ?? null
              : null
          );
          if (eventId) {
            await syncMapAndOccupancy(
              new MapRepository(database),
              new SupabaseMapDataSource(),
              true,
              undefined,
              eventId,
              { userId, esOrganizador: rolGlobal === 'ADMIN' },
            );
            // Spec 16: después del mapa, para que el estand ya esté en el servidor.
            await syncEtiquetasEstandPendientes(database, eventId);
            // Después del mapa, para que la sala ya esté en el servidor (Spec 05, US-5.2).
            if (controlaPuertas) await syncAccesosPendientes(database, eventId);
          }
        }
      } catch (error: unknown) {
        console.warn('Sincronización de eventos o mapa fallida; se reintentará más tarde.', error);
      }

      // Las pulseras bajan también las pegatinas de los estands: van tras el mapa, que trae los
      // estands a los que apuntan. Se lanzan aunque el mapa haya fallado.
      if (!perfilSync) return;
      try {
        const resultado = await syncPulserasPendientes(database, perfilSync);
        if (resultado) setPulserasSyncedAt(new Date());
      } catch (error: unknown) {
        // La subida ya aplicada se conserva: «Mi pulsera» relee igualmente su estado.
        setPulserasSyncedAt(new Date());
        console.warn('Sincronización de pulseras fallida; se reintentará más tarde.', error);
      }
    })();

    if (perfilSync) {
      syncLeadsPendientes(database, perfilSync)
        .then((resultado) => {
          if (!resultado) return;
          setContactosDescartados(resultado.descartados);
          setContactosSyncedAt(new Date());
        })
        .catch((error: unknown) => {
          setContactosSyncedAt(new Date());
          console.warn('Sincronización de contactos fallida; se reintentará más tarde.', error);
        });
    }
  }, [database, userId, rolGlobal, eventoId, controlaPuertas]);

  useEffect(() => {
    onlineRef.current = online;
  }, [online]);

  useEffect(() => {
    if (estado === 'con-sesion') requestSync();
  }, [estado, requestSync]);

  useEffect(() => {
    const previous = wasOnline.current;
    wasOnline.current = online;
    // Solo al pasar de desconectado a conectado; el inicio de sesión ya sincroniza arriba.
    if (online && previous === false) {
      requestSync();
    }
  }, [online, requestSync]);

  const value = useMemo(
    () => ({
      requestSync,
      lastSyncedAt,
      conflictoEventoActivo,
      pulserasSyncedAt,
      contactosSyncedAt,
      contactosDescartados,
    }),
    [requestSync, lastSyncedAt, conflictoEventoActivo, pulserasSyncedAt, contactosSyncedAt, contactosDescartados],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncContextValue {
  const context = useContext(SyncContext);
  if (!context) {
    throw new Error('useSync debe usarse dentro de SyncProvider.');
  }
  return context;
}
