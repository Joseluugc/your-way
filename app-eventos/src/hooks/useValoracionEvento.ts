import { useCallback, useEffect, useState } from 'react';
import { addDatabaseChangeListener, useSQLiteContext } from 'expo-sqlite';
import { GamificationRepository } from '../database/GamificationRepository';
import { getEventos } from '../database/eventQueries';
import type { EventoDelPerfil } from '../domain/auth/authTypes';
import {
  EventRatingError,
  eventoAbiertoParaValorar,
  puedeValorarEvento,
} from '../domain/gamification/eventRating';
import type { EventRating } from '../domain/gamification/ports';
import type { EstrellasValoracion } from '../domain/gamification/passportView';
import { useAuth } from '../providers/AuthProvider';
import { useGamification } from '../providers/GamificationProvider';

export type EstadoValoracionEvento =
  | { tipo: 'oculto' }
  | { tipo: 'pendiente'; evento: EventoDelPerfil }
  | { tipo: 'valorado'; valoracion: EventRating };

const TABLAS: ReadonlySet<string> = new Set(['event_ratings', 'eventos']);
const OCULTO: EstadoValoracionEvento = { tipo: 'oculto' };

/**
 * Bloque «Valora el evento» del pasaporte (Spec 14b, US-14b.5). Lo ven los `ATTENDEE`, `VIP` y
 * `EXHIBITOR` con el evento abierto según la fila local de `eventos`. Tras valorar, muestra lo
 * enviado. Solo lee SQLite y se recarga al cambiar `event_ratings` o `eventos`.
 */
export function useValoracionEvento(): EstadoValoracionEvento {
  const database = useSQLiteContext();
  const { perfil } = useAuth();
  const evento = perfil?.evento ?? null;
  const userId = perfil?.id ?? null;
  const puede = evento !== null && puedeValorarEvento(evento.rol);
  const clave = puede && userId ? `${userId}|${evento.id}` : null;

  const [version, setVersion] = useState(0);
  const [leido, setLeido] = useState<{ clave: string; estado: EstadoValoracionEvento } | null>(null);

  useEffect(() => {
    if (!clave || !evento || !userId) return;
    let activo = true;
    Promise.all([getEventos(database), new GamificationRepository(database).getEventRating(userId, evento.id)])
      .then(([eventos, valoracion]) => {
        if (!activo) return;
        const fila = eventos.find((e) => e.id === evento.id && e.deleted_at === null);
        const estado: EstadoValoracionEvento = valoracion
          ? { tipo: 'valorado', valoracion }
          : eventoAbiertoParaValorar(fila)
            ? { tipo: 'pendiente', evento }
            : OCULTO;
        setLeido({ clave, estado });
      })
      .catch((error: unknown) => console.warn('No se pudo leer la valoración del evento.', error));
    return () => {
      activo = false;
    };
  }, [database, clave, evento, userId, version]);

  useEffect(() => {
    const subscription = addDatabaseChangeListener(({ tableName }) => {
      if (TABLAS.has(tableName)) setVersion((actual) => actual + 1);
    });
    return () => subscription.remove();
  }, []);

  return clave !== null && leido?.clave === clave ? leido.estado : OCULTO;
}

const ERROR_GENERICO = 'No se pudo guardar la valoración. Inténtalo de nuevo.';

/**
 * Envía la valoración del evento con `submitEventRating` (Spec 14b, US-14b.5). Devuelve `true` si
 * se guardó; si no, deja en `error` el mensaje del `EventRatingError` o uno genérico.
 */
export function useEnviarValoracionEvento() {
  const { perfil } = useAuth();
  const { useCases } = useGamification();
  const userId = perfil?.id ?? null;
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enviar = useCallback(
    async (evento: EventoDelPerfil, estrellas: EstrellasValoracion, comentario: string): Promise<boolean> => {
      if (!userId) {
        setError(ERROR_GENERICO);
        return false;
      }
      setEnviando(true);
      setError(null);
      try {
        await useCases.submitEventRating({
          userId,
          eventoId: evento.id,
          rol: evento.rol,
          score: estrellas,
          comment: comentario,
        });
        return true;
      } catch (causa) {
        setError(causa instanceof EventRatingError ? causa.message : ERROR_GENERICO);
        return false;
      } finally {
        setEnviando(false);
      }
    },
    [useCases, userId],
  );

  return { enviar, enviando, error };
}
