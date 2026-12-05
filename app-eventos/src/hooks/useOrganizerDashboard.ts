import { useCallback, useEffect, useState } from 'react';
import { addDatabaseChangeListener, useSQLiteContext } from 'expo-sqlite';
import {
  OrganizerDashboardRepository,
  type OrganizerDashboardStats,
} from '../database/OrganizerDashboardRepository';

interface OrganizerDashboardState {
  stats: OrganizerDashboardStats | null;
  loading: boolean;
  error: string | null;
}

/** Tablas que cambian el Resumen: si cambia una, se vuelve a leer. */
const TABLAS_RESUMEN: ReadonlySet<string> = new Set([
  'access_logs',
  'zones',
  'stands',
  'users',
  'user_stamps',
  'leads',
  // Recuento de sellos del servidor (ranking).
  'ranking_cache',
]);

/** Estadísticas locales del Resumen del evento `eventoId` (vacías si es `null`). */
export function useOrganizerDashboard(eventoId: string | null) {
  const database = useSQLiteContext();
  const [reloadVersion, setReloadVersion] = useState(0);
  const [state, setState] = useState<OrganizerDashboardState>({
    stats: null,
    loading: true,
    error: null,
  });

  useEffect(() => {
    let active = true;
    const repository = new OrganizerDashboardRepository(database);

    void repository
      .getStats(eventoId)
      .then((stats) => {
        if (active) {
          setState({ stats, loading: false, error: null });
        }
      })
      .catch(() => {
        if (active) {
          setState((current) => ({
            ...current,
            loading: false,
            error: 'No se pudieron cargar las estadísticas locales.',
          }));
        }
      });

    return () => {
      active = false;
    };
  }, [database, eventoId, reloadVersion]);

  useEffect(() => {
    const subscription = addDatabaseChangeListener(({ tableName }) => {
      if (TABLAS_RESUMEN.has(tableName)) {
        setReloadVersion((version) => version + 1);
      }
    });

    return () => subscription.remove();
  }, []);

  const refresh = useCallback(() => {
    setState((current) => ({ ...current, loading: true, error: null }));
    setReloadVersion((version) => version + 1);
  }, []);

  return { ...state, refresh };
}