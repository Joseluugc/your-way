/**
 * Valorar un stand sellado (Spec 14b, US-14b.2 y US-14b.3). Lógica pura, sin React Native ni Expo.
 *
 * En una sola transacción guarda la valoración (reglas de la Spec 10), suma +25 XP (`RATING`)
 * y registra los niveles nuevos de «Crítico de stands». Si algo falla, no queda nada guardado.
 * Después publica `StandRatingSubmitted` y un `HapticFeedbackRequested` por nivel nuevo.
 * La sincronización la pide quien lo llama (`GamificationProvider`).
 */
import {
    CODIGO_NIVEL_CRITICO,
    NIVELES_CRITICO,
    nivelesNuevos,
    type NivelCritico,
} from './criticoStands.ts';
import type { ClockPort, EventBusPort, GamificationRepositoryPort, IdGeneratorPort } from './ports.ts';
import { RatingError, assertCanRate } from './rating.ts';
import type { StandRating, UUID, XpTransaction } from './types.ts';
import { BASE_XP, createXpTransaction } from './xpLedger.ts';

export interface SubmitStandRatingDependencies {
    repository: GamificationRepositoryPort;
    bus: EventBusPort;
    ids: IdGeneratorPort;
    clock: ClockPort;
}

export interface SubmitStandRatingInput {
    userId: UUID;
    standId: UUID;
    eventoId: UUID;
    /** Estrellas elegidas; el dominio exige un entero de 1 a 5. */
    score: number;
}

export interface SubmitStandRatingResult {
    rating: StandRating;
    xp: XpTransaction;
    /** Niveles de «Crítico de stands» conseguidos con esta valoración (normalmente ninguno). */
    nivelesNuevos: NivelCritico[];
}

const NIVEL_POR_CODIGO = new Map(NIVELES_CRITICO.map((nivel) => [CODIGO_NIVEL_CRITICO[nivel], nivel]));

/** `UNIQUE (user_id, stand_id)`: otra valoración simultánea se adelantó. */
function isUniqueViolation(error: unknown): boolean {
    if (typeof error !== 'object' || error === null || !('message' in error)) return false;
    return String(error.message).includes('UNIQUE constraint failed');
}

export async function submitStandRating(
    deps: SubmitStandRatingDependencies,
    input: SubmitStandRatingInput,
): Promise<SubmitStandRatingResult> {
    const { repository, ids, clock } = deps;

    const result = await repository.withTransaction(async () => {
        const stamp = await repository.getStamp(input.userId, input.standId);
        const existingRating = await repository.getRating(input.userId, input.standId);
        const check = { score: input.score, stamp, existingRating };
        assertCanRate(check);

        const createdAt = clock.now().toISOString();
        const rating: StandRating = {
            id: ids.uuid(),
            user_id: input.userId,
            stand_id: input.standId,
            stars: check.score,
            created_at: createdAt,
        };
        try {
            await repository.insertRating(rating);
        } catch (error) {
            if (isUniqueViolation(error)) throw new RatingError('ALREADY_RATED');
            throw error;
        }

        const faction = await repository.getAttendeeFaction(input.userId, input.eventoId);
        const xp = createXpTransaction({
            id: ids.uuid(),
            userId: input.userId,
            factionId: faction?.faction_id ?? null,
            eventoId: input.eventoId,
            sourceType: 'RATING',
            referenceId: rating.id,
            baseXp: BASE_XP.RATING,
            multiplier: 1,
            createdAt,
        });
        await repository.insertXpTransaction(xp);

        // Insignia: porcentaje de stands activos del evento valorados. No da XP.
        const valorados = (await repository.listRatings(input.userId, input.eventoId)).length;
        const total = await repository.countActiveStands(input.eventoId);
        const conseguidos = (await repository.listAchievements(input.userId, input.eventoId))
            .map((achievement) => (achievement.code ? NIVEL_POR_CODIGO.get(achievement.code) : undefined))
            .filter((nivel): nivel is NivelCritico => nivel !== undefined);
        const nuevos = nivelesNuevos(valorados, total, conseguidos);
        for (const nivel of nuevos) {
            await repository.insertAchievement({
                id: ids.uuid(),
                user_id: input.userId,
                evento_id: input.eventoId,
                code: CODIGO_NIVEL_CRITICO[nivel],
                achievement_id: null,
                unlocked_at: createdAt,
            });
        }

        return { rating, xp, nivelesNuevos: nuevos };
    });

    // Se publica tras persistir, fuera de la transacción.
    deps.bus.publish('StandRatingSubmitted', {
        v: 1,
        ratingId: result.rating.id,
        userId: input.userId,
        standId: input.standId,
        eventoId: input.eventoId,
        stars: result.rating.stars,
        submittedAt: result.rating.created_at,
    });
    for (let index = 0; index < result.nivelesNuevos.length; index += 1) {
        deps.bus.publish('HapticFeedbackRequested', {
            v: 1,
            kind: 'ACHIEVEMENT_UNLOCKED',
            requestedAt: result.rating.created_at,
        });
    }

    return result;
}