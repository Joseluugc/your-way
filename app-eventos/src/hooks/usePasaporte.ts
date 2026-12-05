import { addDatabaseChangeListener, useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { GamificationRepository } from '../database/GamificationRepository';
import { construirPasaporte, type PassportViewData } from '../domain/gamification/passportView';

/** Tablas que cambian lo que muestra el pasaporte: al sellar, valorar, sincronizar o editar el mapa. */
const TABLAS_PASAPORTE = new Set(['stands', 'user_stamps', 'stand_ratings', 'xp_transactions']);

/**
 * Sellos, XP y progreso del asistente en el evento (Spec 12, US-12.6). Lee SQLite (funciona sin
 * conexión) y vuelve a leer al cambiar sus tablas, así que el porcentaje se actualiza al sellar.
 * `null` mientras carga. Los tramos de premio llegan con la TASK-44 (`prize_tiers`).
 */
export function usePasaporte(userId: string | null, eventoId: string | null): PassportViewData | null {
  const database = useSQLiteContext();
  const [version, setVersion] = useState(0);
  const [leido, setLeido] = useState<{ clave: string; datos: PassportViewData } | null>(null);
  const clave = userId && eventoId ? `${userId}|${eventoId}` : null;

  useEffect(() => {
    const subscription = addDatabaseChangeListener(({ tableName }) => {
      if (TABLAS_PASAPORTE.has(tableName)) setVersion((actual) => actual + 1);
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (!userId || !eventoId || !clave) return;
    let activo = true;
    const repositorio = new GamificationRepository(database);
    Promise.all([
      repositorio.listStandsDeEvento(eventoId),
      repositorio.listStamps(userId, eventoId),
      repositorio.listRatings(userId, eventoId),
      repositorio.xpDeSellos(userId, eventoId),
      repositorio.sumXp(userId, eventoId),
    ])
      .then(([stands, sellos, valoraciones, xpPorSello, xpTotal]) => {
        if (!activo) return;
        const datos = construirPasaporte({ stands, sellos, valoraciones, xpPorSello, xpTotal, tramos: [] });
        setLeido({ clave, datos });
      })
      .catch((error: unknown) => console.warn('No se pudo leer el pasaporte.', error));
    return () => {
      activo = false;
    };
  }, [database, userId, eventoId, clave, version]);

  return clave !== null && leido?.clave === clave ? leido.datos : null;
}
