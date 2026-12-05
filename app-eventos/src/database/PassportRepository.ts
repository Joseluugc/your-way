import type { SQLiteDatabase } from 'expo-sqlite';
import type { PassportSource } from '../domain/gamification/passportData.ts';
import type { UUID } from '../domain/gamification/types.ts';
import { GamificationRepository } from './GamificationRepository.ts';
import { PrizeTierRepository } from './PrizeTierRepository.ts';

/**
 * Lecturas del pasaporte (Spec 14b, US-14b.1). Solo lee SQLite: funciona en modo avión.
 * Reutiliza `GamificationRepository` (stands, sellos, valoraciones, insignias y XP) y
 * `PrizeTierRepository` (tramos de premio, Spec 12).
 */
export class PassportRepository {
    private readonly gamification: GamificationRepository;
    private readonly premios: PrizeTierRepository;

    constructor(database: SQLiteDatabase) {
        this.gamification = new GamificationRepository(database);
        this.premios = new PrizeTierRepository(database);
    }

    async load(userId: UUID, eventoId: UUID): Promise<PassportSource> {
        const [stands, stamps, ratings, achievements, xpTotal, stampXp, tramos] = await Promise.all([
            this.gamification.listStandsDeEvento(eventoId),
            this.gamification.listStamps(userId, eventoId),
            this.gamification.listRatings(userId, eventoId),
            this.gamification.listAchievements(userId, eventoId),
            this.gamification.sumXp(userId, eventoId),
            this.gamification.xpDeSellos(userId, eventoId),
            this.premios.getTramos(eventoId),
        ]);

        return {
            eventoId,
            stands,
            stamps,
            ratings,
            stampXp,
            xpTotal,
            // Solo las insignias fijas (`code`); los logros de stands y salas van en `useLogrosPasaporte`.
            achievementCodes: achievements.flatMap((achievement) => (achievement.code ? [achievement.code] : [])),
            tramos,
        };
    }
}
