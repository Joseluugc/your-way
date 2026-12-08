import { useCallback, useEffect, useMemo, useState } from 'react';
import { addDatabaseChangeListener, useSQLiteContext } from 'expo-sqlite';
import { useNetworkState } from 'expo-network';
import { horaAccesoUtc } from '../domain/b2b/accessLog';
import { getMapSnapshot } from '../domain/map/getMapSnapshot';
import { syncMapAndOccupancy } from '../domain/map/syncMapAndOccupancy';
import type { AccessLog, MapSnapshot } from '../domain/map/mapTypes';
import { MapRepository } from '../database/MapRepository';
import { SupabaseMapDataSource } from '../sync/supabaseMapDataSource';
import { ensureSession, supabase } from '../lib/supabase';
import { syncEventos } from '../sync/eventosSync';
import type { Evento } from '../database/eventQueries';
import { eventosDelPerfil } from '../domain/eventos/eventoActivo';
import { useAuth } from '../providers/AuthProvider';
import { useEventNotifications } from '../providers/NotificationProvider';
import { useCapacityThresholdAlerts } from './useCapacityThresholdAlerts';

type MapSyncStatus = 'idle' | 'offline' | 'syncing' | 'synced' | 'realtime' | 'error';

interface MapDataState {
  snapshot: MapSnapshot | null;
  events: Evento[];
  eventsLoaded: boolean;
  loading: boolean;
  error: string | null;
  syncError: string | null;
  syncStatus: MapSyncStatus;
}

export function useMapData() {
  const database = useSQLiteContext();
  const networkState = useNetworkState();
  const { perfil } = useAuth();
  const { publishAlert } = useEventNotifications();
  const isOffline =
    networkState.isConnected === false || networkState.isInternetReachable === false;
  const isOnline =
    networkState.isConnected === true && networkState.isInternetReachable !== false;
  const [reloadVersion, setReloadVersion] = useState(0);
  const [syncVersion, setSyncVersion] = useState(0);
  const [state, setState] = useState<MapDataState>({
    snapshot: null,
    events: [],
    eventsLoaded: false,
    loading: true,
    error: null,
    syncError: null,
    syncStatus: 'idle',
  });
  const [activeEventId, setActiveEventId] = useState<string | null>(null);
  const syncUserId = perfil?.id ?? null;
  const esOrganizador = perfil?.rol === 'ADMIN';
  const handleCapacityAlertError = useCallback((alertError: unknown) => {
    setState((current) => ({
      ...current,
      syncError: alertError instanceof Error
        ? `No se pudo guardar la alerta automática de aforo. ${alertError.message}`
        : 'No se pudo guardar la alerta automática de aforo.',
    }));
  }, []);

  useCapacityThresholdAlerts({
    snapshot: state.snapshot,
    initialSyncComplete: state.syncStatus !== 'idle' && state.syncStatus !== 'syncing',
    publishAlert,
    onError: handleCapacityAlertError,
  });

  const refresh = useCallback(() => {
    setReloadVersion((version) => version + 1);
    if (!isOnline) {
      setState((current) => ({
        ...current,
        syncError: 'Sin conexión. Se conservan y muestran los datos guardados en este dispositivo.',
        syncStatus: 'offline',
      }));
      return;
    }

    setState((current) => ({ ...current, syncError: null }));
    setSyncVersion((version) => version + 1);
  }, [isOnline]);

  useEffect(() => {
    let active = true;
    const repository = new MapRepository(database);

    void repository.getEvents()
      // Spec 09b: el selector muestra solo el evento del perfil (o el activo del ADMIN).
      .then((todos) => eventosDelPerfil(todos, perfil))
      .then((events) => {
        if (active) {
          setState((current) => ({ ...current, events, eventsLoaded: true }));
          if (!activeEventId || !events.some((event) => event.id === activeEventId)) {
            setActiveEventId(events[0]?.id ?? null);
          }
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setState((current) => ({
            ...current,
            loading: false,
            eventsLoaded: true,
            error: loadError instanceof Error
              ? `No se pudieron cargar los eventos locales: ${loadError.message}`
              : 'No se pudieron cargar los eventos locales.',
          }));
        }
      });

    return () => {
      active = false;
    };
  }, [database, reloadVersion, activeEventId, perfil]);

  useEffect(() => {
    let active = true;
    const repository = new MapRepository(database);

    void getMapSnapshot(repository, activeEventId)
      .then((snapshot) => {
        if (active) {
          setState((current) => ({
            ...current,
            snapshot,
            loading: false,
            error: null,
            syncStatus: isOffline ? 'offline' : current.syncStatus,
          }));
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setState((current) => ({
            ...current,
            loading: false,
            error: loadError instanceof Error
              ? `No se pudo cargar el mapa local: ${loadError.message}`
              : 'No se pudo cargar el mapa local.',
          }));
        }
      });

    return () => {
      active = false;
    };
  }, [database, reloadVersion, isOffline, activeEventId]);

  useEffect(() => {
    const subscription = addDatabaseChangeListener(({ tableName }) => {
      if (
        tableName === 'stands' ||
        tableName === 'zones' ||
        tableName === 'access_logs' ||
        tableName === 'local_sync_state' ||
        tableName === 'eventos'
      ) {
        setReloadVersion((version) => version + 1);
      }
    });

    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!isOnline || !state.eventsLoaded) {
      return;
    }

    let active = true;
    const repository = new MapRepository(database);

    void Promise.resolve()
      .then(() => {
        if (active) {
          setState((current) => ({
            ...current,
            syncError: null,
            syncStatus: 'syncing',
          }));
        }
        return syncEventos(database)
          .then(() => ensureSession())
          .then((conSesion) =>
            // Sin sesión (Spec 08) se trata como sin red: snapshot local, estands `PENDING`.
            syncMapAndOccupancy(
              repository,
              new SupabaseMapDataSource(),
              conSesion,
              undefined,
              activeEventId,
              syncUserId
                ? { userId: syncUserId, esOrganizador }
                : undefined,
            ),
          );
      })
      .then((result) => {
        if (active) {
          setState((current) => ({
            ...current,
            snapshot: result.snapshot,
            loading: false,
            error: null,
            syncError: null,
            syncStatus: 'synced',
          }));
        }
      })
      .catch((syncError: unknown) => {
        if (active) {
          setState((current) => ({
            ...current,
            loading: false,
            syncError: syncError instanceof Error
              ? `No se pudo sincronizar el mapa; se mantienen los datos locales. ${syncError.message}`
              : 'No se pudo sincronizar el mapa; se mantienen los datos locales.',
            syncStatus: 'error',
          }));
        }
      });

    return () => {
      active = false;
    };
  }, [database, isOnline, syncVersion, state.eventsLoaded, activeEventId, syncUserId, esOrganizador]);

  useEffect(() => {
    if (!isOnline || typeof supabase.channel !== 'function') {
      setState((current) => ({ ...current, syncStatus: 'offline' }));
      return;
    }

    let active = true;
    const repository = new MapRepository(database);
    const channel = supabase
      .channel(`map-access-logs-${activeEventId ?? 'all'}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'access_logs' },
        (payload: { new?: unknown; old?: unknown }) => {
          const row = payload.new;
          if (!isRecord(row)) return;
          if (!isUuid(row.id) || (row.action !== 'ENTRY' && row.action !== 'EXIT')) return;
          if (row.zone_id !== null && typeof row.zone_id !== 'string') return;
          if (row.timestamp !== null && typeof row.timestamp !== 'string') return;

          const accessLog: AccessLog = {
            id: row.id,
            user_id: null,
            zone_id: typeof row.zone_id === 'string' ? row.zone_id : null,
            action: row.action,
            timestamp: typeof row.timestamp === 'string' ? horaAccesoUtc(row.timestamp) : null,
          };
          void repository.saveAccessLog(accessLog).then(() => {
            if (active) {
              setState((current) => ({
                ...current,
                syncStatus: 'realtime',
                syncError: null,
              }));
              setReloadVersion((version) => version + 1);
            }
          });
        },
      );

    void channel.subscribe((status) => {
      if (!active || (status !== 'SUBSCRIBED')) return;
      void (async () => {
        try {
          const { data, error } = await supabase
            .from('access_logs')
            .select('id, zone_id, action, timestamp')
            .gte('updated_at', (await repository.getLastSyncedAt()) ?? '1970-01-01T00:00:00Z');
          if (error) throw error;
          if (!Array.isArray(data)) return;
          for (const row of data) {
            if (!isRecord(row) || !isUuid(row.id)) continue;
            if (row.action !== 'ENTRY' && row.action !== 'EXIT') continue;
            await repository.saveAccessLog({
              id: row.id,
              user_id: null,
              zone_id: typeof row.zone_id === 'string' ? row.zone_id : null,
              action: row.action,
              timestamp: typeof row.timestamp === 'string' ? horaAccesoUtc(row.timestamp) : null,
            });
          }
          if (active) {
            await repository.recordSuccessfulSync();
            setState((current) => ({ ...current, syncStatus: 'realtime', syncError: null }));
            setReloadVersion((version) => version + 1);
          }
        } catch (realtimeError: unknown) {
          if (active) {
            setState((current) => ({
              ...current,
              syncStatus: 'synced',
              syncError: realtimeError instanceof Error
                ? `No se pudo completar el delta de aforo; se conservan los datos locales. ${realtimeError.message}`
                : 'No se pudo completar el delta de aforo; se conservan los datos locales.',
            }));
          }
        }
      })();
    });

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [database, isOnline, activeEventId]);

  return useMemo(
    () => ({
      ...state,
      activeEventId,
      setActiveEventId,
      isOffline,
      refresh,
    }),
    [state, activeEventId, isOffline, refresh],
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
