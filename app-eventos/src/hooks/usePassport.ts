import { useCallback, useEffect, useState } from 'react';
import { addDatabaseChangeListener, useSQLiteContext } from 'expo-sqlite';
import { PassportRepository } from '../database/PassportRepository';
import { toPassportViewData, type PassportScreenData } from '../domain/gamification/passportData';
import { useAuth } from '../providers/AuthProvider';

interface PassportState {
  data: PassportScreenData | null;
  loading: boolean;
  error: string | null;
}

/**
 * Tablas cuyo cambio puede alterar el pasaporte: sellos, valoraciones, XP, insignias, stands y
 * tramos de premio (Spec 12).
 */
const TABLAS_PASAPORTE: ReadonlySet<string> = new Set([
  'user_stamps',
  'stand_ratings',
  'xp_transactions',
  'user_achievements',
  'stands',
  'prize_tiers',
]);

/**
 * Pasaporte del asistente en su evento activo (Spec 14b, US-14b.1; T031 de la Spec 04).
 * Solo lee SQLite, así que funciona en modo avión. Se recarga cuando cambia alguna tabla del
 * pasaporte (por ejemplo, tras valorar un stand) sin reiniciar la app.
 */
export function usePassport() {
  const database = useSQLiteContext();
  const { perfil } = useAuth();
  // Mismo jugador que `useStampScanner`: `perfil.id` es el `user_id` de `user_stamps`.
  const userId = perfil?.evento ? perfil.id : null;
  const eventoId = perfil?.evento?.id ?? null;

  const [reloadVersion, setReloadVersion] = useState(0);
  const [state, setState] = useState<PassportState>({ data: null, loading: true, error: null });

  useEffect(() => {
    if (!userId || !eventoId) return;

    let active = true;
    const repository = new PassportRepository(database);

    void repository
      .load(userId, eventoId)
      .then((source) => {
        if (active) setState({ data: toPassportViewData(source), loading: false, error: null });
      })
      .catch(() => {
        if (active) {
          setState((current) => ({
            ...current,
            loading: false,
            error: 'No se pudo cargar el pasaporte.',
          }));
        }
      });

    return () => {
      active = false;
    };
  }, [database, userId, eventoId, reloadVersion]);

  useEffect(() => {
    const subscription = addDatabaseChangeListener(({ tableName }) => {
      if (TABLAS_PASAPORTE.has(tableName)) setReloadVersion((version) => version + 1);
    });
    return () => subscription.remove();
  }, []);

  const refresh = useCallback(() => {
    setState((current) => ({ ...current, loading: true, error: null }));
    setReloadVersion((version) => version + 1);
  }, []);

  // Sin evento activo no hay pasaporte que leer: se deriva aquí en vez de guardarlo en el estado.
  if (!userId || !eventoId) return { data: null, loading: false, error: null, refresh };
  return { ...state, refresh };
}
