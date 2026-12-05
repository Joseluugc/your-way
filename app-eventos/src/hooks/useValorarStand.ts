import { useCallback, useState } from 'react';
import type { EstrellasValoracion } from '../domain/gamification/passportView';
import { RatingError } from '../domain/gamification/rating';
import { useAuth } from '../providers/AuthProvider';
import { useGamification } from '../providers/GamificationProvider';

const ERROR_GENERICO = 'No se pudo guardar la valoración. Inténtalo de nuevo.';

/**
 * Valorar un stand sellado (Spec 14b, US-14b.2). Llama a `submitStandRating`, que guarda la
 * valoración, el XP y la insignia en una transacción y pide la sincronización. Devuelve `true`
 * si se guardó; si no, deja en `error` el mensaje del `RatingError` o uno genérico.
 */
export function useValorarStand() {
  const { perfil } = useAuth();
  const { useCases } = useGamification();
  // Mismo jugador que `useStampScanner` y `usePassport`.
  const userId = perfil?.evento ? perfil.id : null;
  const eventoId = perfil?.evento?.id ?? null;

  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enviar = useCallback(
    async (standId: string, estrellas: EstrellasValoracion): Promise<boolean> => {
      if (!userId || !eventoId) {
        setError(ERROR_GENERICO);
        return false;
      }
      setEnviando(true);
      setError(null);
      try {
        await useCases.submitStandRating({ userId, eventoId, standId, score: estrellas });
        return true;
      } catch (causa) {
        setError(causa instanceof RatingError ? causa.message : ERROR_GENERICO);
        return false;
      } finally {
        setEnviando(false);
      }
    },
    [useCases, userId, eventoId],
  );

  return { enviar, enviando, error };
}
