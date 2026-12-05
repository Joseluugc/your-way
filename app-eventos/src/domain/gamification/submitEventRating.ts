/**
 * Valorar el evento (Spec 14b, US-14b.5). Lógica pura, sin React Native ni Expo.
 * En una transacción comprueba las reglas de `eventRating.ts` y guarda la valoración en
 * `event_ratings` con `synced = 0`; no da XP. La sube `syncGamification` (Spec 14a), que pide
 * quien lo llama (`GamificationProvider`).
 */
import type { RolEvento } from '../auth/authTypes.ts';
import { EventRatingError, assertCanRateEvent, normalizarComentario } from './eventRating.ts';
import type { ClockPort, EventRating, GamificationRepositoryPort, IdGeneratorPort } from './ports.ts';
import type { UUID } from './types.ts';

export interface SubmitEventRatingDependencies {
  repository: GamificationRepositoryPort;
  ids: IdGeneratorPort;
  clock: ClockPort;
}

export interface SubmitEventRatingInput {
  userId: UUID;
  eventoId: UUID;
  /** Rol en el evento: el del perfil o, tras la finalización, el guardado en el aviso. */
  rol: RolEvento;
  score: number;
  comment: string | null;
}

/** `UNIQUE (evento_id, user_id)`: otra valoración simultánea se adelantó. */
function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('message' in error)) return false;
  return String(error.message).includes('UNIQUE constraint failed');
}

export async function submitEventRating(
  deps: SubmitEventRatingDependencies,
  input: SubmitEventRatingInput,
): Promise<EventRating> {
  const { repository, ids, clock } = deps;
  return repository.withTransaction(async () => {
    const existing = await repository.getEventRating(input.userId, input.eventoId);
    const check = { score: input.score, comment: input.comment, rol: input.rol, existing };
    assertCanRateEvent(check);

    const rating: EventRating = {
      id: ids.uuid(),
      evento_id: input.eventoId,
      user_id: input.userId,
      stars: check.score,
      comment: normalizarComentario(input.comment),
      created_at: clock.now().toISOString(),
    };
    try {
      await repository.insertEventRating(rating);
    } catch (error) {
      if (isUniqueViolation(error)) throw new EventRatingError('ALREADY_RATED');
      throw error;
    }
    return rating;
  });
}
