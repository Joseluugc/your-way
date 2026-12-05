import type { SQLiteDatabase } from 'expo-sqlite';
import type { FactionScore, IRankingProjectionPort, StandRankingEntry } from '../domain/gamification/ports.ts';
import { rankStands, type RankingInput } from '../domain/gamification/ranking.ts';
import { rankingSyncScope } from './GamificationRepository.ts';

interface FilaRanking {
    id: string;
    name: string;
    rating_count: number | null;
    average: number | null;
    stamp_count: number | null;
    pendientes: number;
    suma_pendientes: number;
}

/**
 * Ranking de stands sin red (Spec 14b, US-14b.4; contracts/ranking-projection-port.md).
 * Parte de `ranking_cache`, que baja la Spec 14a, y le suma las valoraciones del móvil aún sin
 * subir (`stand_ratings.synced = 0`, que solo pueden ser las propias) para que el asistente vea
 * su aportación al momento. Una valoración ya subida (`synced = 1`) no se suma aunque la bajada
 * del ranking haya fallado: se corrige en la siguiente sincronización. Nunca accede a la red.
 */
export class SqliteRankingProjection implements IRankingProjectionPort {
    private readonly database: SQLiteDatabase;

    constructor(database: SQLiteDatabase) {
        this.database = database;
    }

    async getStandRanking(eventoId: string): Promise<StandRankingEntry[]> {
        // Base: los stands locales no borrados. Un stand sin fila en la caché sale sin valoraciones.
        const filas = await this.database.getAllAsync<FilaRanking>(
            `SELECT s.id, s.name, rc.rating_count, rc.average, rc.stamp_count,
              (SELECT COUNT(*) FROM stand_ratings r WHERE r.stand_id = s.id AND r.synced = 0) AS pendientes,
              (SELECT COALESCE(SUM(r.stars), 0) FROM stand_ratings r
                WHERE r.stand_id = s.id AND r.synced = 0) AS suma_pendientes
       FROM stands s
       LEFT JOIN ranking_cache rc ON rc.evento_id = s.evento_id AND rc.stand_id = s.id
       WHERE s.evento_id = ? AND s.deleted_at IS NULL`,
            eventoId,
        );

        const entradas: RankingInput[] = filas.map((fila) => {
            const enCache = fila.average === null ? 0 : (fila.rating_count ?? 0);
            const ratingCount = enCache + fila.pendientes;
            const suma = enCache * (fila.average ?? 0) + fila.suma_pendientes;
            return {
                standId: fila.id,
                standName: fila.name,
                ratingCount,
                averageStars: ratingCount > 0 ? suma / ratingCount : null,
                stampCount: fila.stamp_count ?? 0,
            };
        });
        return rankStands(entradas);
    }

    /** El marcador de facciones (T066/T067) queda fuera de la Spec 14b: aún no hay datos que leer. */
    async getFactionScores(): Promise<FactionScore[]> {
        return [];
    }

    async getLastUpdatedAt(eventoId: string): Promise<string | null> {
        const fila = await this.database.getFirstAsync<{ last_synced_at: string }>(
            'SELECT last_synced_at FROM local_sync_state WHERE scope = ?',
            rankingSyncScope(eventoId),
        );
        return fila?.last_synced_at ?? null;
    }
}
