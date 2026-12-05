import { useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { LogroEventoRepository } from '../database/LogroEventoRepository';
import type { EventAchievement } from '../domain/gamification/logrosEvento';

/**
 * Logros configurables del evento leídos de SQLite (Spec 12). Se vuelven a leer cuando cambia
 * `snapshot` (el mapa tras sincronizar) o `version` (un guardado local).
 */
export function useLogrosEvento(
  eventoId: string | null,
  snapshot: unknown,
  version: number,
): EventAchievement[] {
  const database = useSQLiteContext();
  // Se guarda el evento leído para no mostrar logros de otro evento mientras se lee el nuevo.
  const [leidos, setLeidos] = useState<{ eventoId: string; logros: EventAchievement[] } | null>(null);

  useEffect(() => {
    if (!eventoId) return;
    let activo = true;
    new LogroEventoRepository(database)
      .getLogrosDeEvento(eventoId)
      .then((logros) => {
        if (activo) setLeidos({ eventoId, logros });
      })
      .catch((error: unknown) => console.warn('No se pudieron leer los logros del evento.', error));
    return () => {
      activo = false;
    };
  }, [database, eventoId, snapshot, version]);

  return eventoId !== null && leidos?.eventoId === eventoId ? leidos.logros : [];
}
