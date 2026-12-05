import { addDatabaseChangeListener, useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { LogroEventoRepository } from '../database/LogroEventoRepository';
import { logrosDelPasaporte, type LogrosPasaporte } from '../domain/gamification/logrosConseguidos';

const VACIO: LogrosPasaporte = { conseguidos: [], pendientes: [] };

/**
 * Logros del evento en el pasaporte (Spec 12, US-12.5): los conseguidos por la persona y los
 * que le faltan. Lee SQLite (funciona sin conexión) y vuelve a leer cuando cambian
 * `user_achievements` o `event_achievements`: al sellar, al sincronizar o al editar el mapa.
 */
export function useLogrosPasaporte(userId: string | null, eventoId: string | null): LogrosPasaporte {
  const database = useSQLiteContext();
  const [version, setVersion] = useState(0);
  const [leidos, setLeidos] = useState<{ clave: string; logros: LogrosPasaporte } | null>(null);
  const clave = userId && eventoId ? `${userId}|${eventoId}` : null;

  useEffect(() => {
    const subscription = addDatabaseChangeListener(({ tableName }) => {
      if (tableName === 'user_achievements' || tableName === 'event_achievements') {
        setVersion((actual) => actual + 1);
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!userId || !eventoId || !clave) return;
    let activo = true;
    const repositorio = new LogroEventoRepository(database);
    Promise.all([
      repositorio.getLogrosDeEvento(eventoId),
      repositorio.getLogrosConseguidos(userId, eventoId),
    ])
      .then(([activos, conseguidos]) => {
        if (activo) setLeidos({ clave, logros: logrosDelPasaporte(activos, conseguidos) });
      })
      .catch((error: unknown) => console.warn('No se pudieron leer los logros del pasaporte.', error));
    return () => {
      activo = false;
    };
  }, [database, userId, eventoId, clave, version]);

  return clave !== null && leidos?.clave === clave ? leidos.logros : VACIO;
}
