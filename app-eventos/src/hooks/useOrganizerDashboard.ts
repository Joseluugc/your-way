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

export function useOrganizerDashboard() {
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
      .getStats()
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
  }, [database, reloadVersion]);

  useEffect(() => {
    const subscription = addDatabaseChangeListener(({ tableName }) => {
      if (tableName === 'access_logs' || tableName === 'zones') {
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