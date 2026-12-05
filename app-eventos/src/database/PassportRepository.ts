import type { SQLiteDatabase } from 'expo-sqlite';
import type { PassportSource } from '../domain/gamification/passportData.ts';
import type { GamificationStand } from '../domain/gamification/ports.ts';
import type { UUID } from '../domain/gamification/types.ts';
import { GamificationRepository } from './GamificationRepository.ts';

/**
 * Lecturas del pasaporte (Spec 14b, US-14b.1). Solo lee SQLite: funciona en modo avión.
 * Reutiliza `GamificationRepository` para sellos, valoraciones, insignias y XP total.
 */
export class PassportRepository {
    private readonly database: SQLiteDatabase;
    private readonly gamification: GamificationRepository;

    constructor(database: SQLiteDatabase) {
        this.database = database;
        this.gamification = new GamificationRepository(database);
    }

    async load(userId: UUID, eventoId: UUID): Promise<PassportSource> {
        const [stands, stamps, ratings, achievements, xpTotal, stampXpRows] = await Promise.all([
            this.database.getAllAsync<GamificationStand>(
                `SELECT id, name, evento_id, deleted_at FROM stands
         WHERE evento_id = ? AND deleted_at IS NULL
         ORDER BY name COLLATE NOCASE, id`,
                eventoId,
            ),
            this.gamification.listStamps(userId, eventoId),
            this.gamification.listRatings(userId, eventoId),
            this.gamification.listAchievements(userId, eventoId),
            this.gamification.sumXp(userId, eventoId),
            this.database.getAllAsync<{ reference_id: string; final_xp: number }>(
                `SELECT reference_id, final_xp FROM xp_transactions
         WHERE user_id = ? AND evento_id = ? AND source_type = 'STAMP'`,
                userId,
                eventoId,
            ),
        ]);

        return {
            eventoId,
            stands,
            stamps,
            ratings,
            stampXp: new Map(stampXpRows.map((row) => [row.reference_id, row.final_xp])),
            xpTotal,
            achievementCodes: achievements.map((achievement) => achievement.code),
        };
    }
}