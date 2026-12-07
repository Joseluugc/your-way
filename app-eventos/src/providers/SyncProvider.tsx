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
   * Hora local de la última sincronización de pulseras (Spec 15), para que «Mi pulsera» relea su
   * estado (pendiente, confirmada o rechazada).
   */
  pulserasSyncedAt: Date | null;
  /** Hora local de la última sincronización de contactos B2B (Spec 15), para releer la lista. */
  contactosSyncedAt: Date | null;
}

const SyncContext = createContext<SyncContextValue | null>(null);

/**
 * Dispara la sincronización de `eventos`, la de las pulseras (subida de las propias y bajada de
 * las del evento) y la de los contactos B2B (Spec 15) al tener sesión (al abrir la app o tras el
 * login) y al recuperar la conexión. Sin sesión, se omiten. Debe montarse dentro de `AuthProvider`.
 */
export function SyncProvider({ children }: PropsWithChildren) {
  const database = useSQLiteContext();
  const { estado, perfil } = useAuth();
  const userId = perfil?.id ?? null;
  const rolGlobal = perfil?.rol ?? null;
  const eventoId = perfil?.evento?.id ?? null;
  const networkState = useNetworkState();
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [conflictoEventoActivo, setConflictoEventoActivo] = useState(false);
  const [pulserasSyncedAt, setPulserasSyncedAt] = useState<Date | null>(null);
  const [contactosSyncedAt, setContactosSyncedAt] = useState<Date | null>(null);
  const wasOnline = useRef<boolean | null>(null);

  const requestSync = useCallback(() => {
    syncEventos(database)
      .then((resultado) => {
        setLastSyncedAt(new Date());
        setConflictoEventoActivo(resultado.conflictoEventoActivo);
      })
      .catch((error: unknown) => {
        console.warn('Sincronización de eventos fallida; se reintentará más tarde.', error);
      });
    if (userId && rolGlobal) {
      const perfilSync = { id: userId, rol: rolGlobal, eventoId };
      syncPulserasPendientes(database, perfilSync)
        .then((resultado) => {
          if (resultado) setPulserasSyncedAt(new Date());
        })
        .catch((error: unknown) => {
          // La subida ya aplicada se conserva: «Mi pulsera» relee igualmente su estado.
          setPulserasSyncedAt(new Date());
          console.warn('Sincronización de pulseras fallida; se reintentará más tarde.', error);
        });
      syncLeadsPendientes(database, perfilSync)
        .then((resultado) => {
          if (resultado) setContactosSyncedAt(new Date());
        })
        .catch((error: unknown) => {
          setContactosSyncedAt(new Date());
          console.warn('Sincronización de contactos fallida; se reintentará más tarde.', error);
        });
    }
  }, [database, userId, rolGlobal, eventoId]);

  useEffect(() => {
    if (estado === 'con-sesion') requestSync();
  }, [estado, requestSync]);

  const online = networkState.isConnected === true && networkState.isInternetReachable !== false;

  useEffect(() => {
    const previous = wasOnline.current;
    wasOnline.current = online;
    // Solo al pasar de desconectado a conectado; el inicio de sesión ya sincroniza arriba.
    if (online && previous === false) {
      requestSync();
    }
  }, [online, requestSync]);

  const value = useMemo(
    () => ({ requestSync, lastSyncedAt, conflictoEventoActivo, pulserasSyncedAt, contactosSyncedAt }),
    [requestSync, lastSyncedAt, conflictoEventoActivo, pulserasSyncedAt, contactosSyncedAt],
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
