import assert from 'node:assert/strict';
import test from 'node:test';
import { GamificationRepository } from '../src/database/GamificationRepository.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { SqliteRankingProjection } from '../src/database/SqliteRankingProjection.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 14b, US-14b.4: SqliteRankingProjection frente a contracts/ranking-projection-port.md.

const EVENTO_ID = 'eeeeeeee-0000-4000-8000-000000000054';
const OTRO_EVENTO_ID = 'eeeeeeee-0000-4000-8000-000000000055';
const USER_ID = '850e8400-e29b-41d4-a716-0000000000cc';
const stand = (n) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Base inicializada con dos eventos y los stands indicados (`[n, nombre, evento?, borrado?]`). */
async function conBase(stands, prueba) {
    const temp = createTempDatabase('your-way-ranking-');
    try {
        const wasDev = globalThis.__DEV__;
        globalThis.__DEV__ = false;
        try {
            await initializeAppDatabase(temp.database);
        } finally {
            globalThis.__DEV__ = wasDev;
        }
        const { sqlite } = temp;
        const insertEvento = sqlite.prepare(
            `INSERT INTO eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion, updated_at, sync_status)
       VALUES (?, 'Evento', '2026-12-05T09:00:00Z', '2026-12-05T20:00:00Z', 'Sala', NULL, '2026-12-05T09:00:00Z', 'synced')`,
        );
        insertEvento.run(EVENTO_ID);
        insertEvento.run(OTRO_EVENTO_ID);
        const insertStand = sqlite.prepare(
            'INSERT INTO stands (id, name, map_x, map_y, evento_id, deleted_at) VALUES (?, ?, 0, 0, ?, ?)',
        );
        for (const [n, nombre, evento = EVENTO_ID, borrado = null] of stands) {
            insertStand.run(stand(n), nombre, evento, borrado);
        }
        await prueba({
            sqlite,
            repository: new GamificationRepository(temp.database),
            projection: new SqliteRankingProjection(temp.database),
        });
    } finally {
        temp.cleanup();
    }
}

/** Fila remota de `ranking_stands` (Spec 14a). */
const remota = (n, ratingCount, average, stampCount = 0) => ({
    stand_id: stand(n),
    bayesian_score: 0,
    rating_count: ratingCount,
    average_stars: average,
    stamp_count: stampCount,
});

function insertarValoracion(sqlite, n, stars, synced) {
    sqlite.prepare(
        `INSERT INTO stand_ratings (id, user_id, stand_id, stars, created_at, synced)
     VALUES (?, ?, ?, ?, '2026-12-05T10:00:00.000Z', ?)`,
    ).run(`r-${n}`, USER_ID, stand(n), stars, synced);
}

test('[US-14b.4] ordena la caché por media bayesiana', async () => {
    await conBase([[1, 'Robótica'], [2, 'Café'], [3, 'Arte']], async ({ repository, projection }) => {
        await repository.replaceRankingCache(
            EVENTO_ID,
            [remota(1, 10, 4.5, 7), remota(2, 1, 5), remota(3, 4, 3)],
            '2026-12-05T11:00:00.000Z',
        );

        const ranking = await projection.getStandRanking(EVENTO_ID);

        // C = (45 + 5 + 12) / 15 = 4,13: Café (una sola de 5) no adelanta a Robótica (diez de 4,5).
        assert.deepEqual(ranking.map((e) => [e.position, e.standName]), [
            [1, 'Robótica'],
            [2, 'Café'],
            [3, 'Arte'],
        ]);
        assert.deepEqual(
            [ranking[0].averageStars, ranking[0].ratingCount, ranking[0].stampCount],
            [4.5, 10, 7],
        );
    });
});

test('[US-14b.4] con la misma puntuación desempata por valoraciones y por nombre sin mayúsculas', async () => {
    await conBase([[1, 'Robótica'], [2, 'café'], [3, 'Arte'], [4, 'Diseño']], async ({ repository, projection }) => {
        // Todas con media 4: C = 4 y todas puntúan 4.
        await repository.replaceRankingCache(
            EVENTO_ID,
            [remota(1, 3, 4), remota(2, 1, 4), remota(3, 1, 4), remota(4, 2, 4)],
            '2026-12-05T11:00:00.000Z',
        );

        const ranking = await projection.getStandRanking(EVENTO_ID);

        assert.deepEqual(ranking.map((e) => [e.position, e.standName]), [
            [1, 'Robótica'],
            [2, 'Diseño'],
            [3, 'Arte'],
            [4, 'café'],
        ]);
    });
});

test('[US-14b.4] una valoración propia aún sin subir cuenta al momento y cambia C', async () => {
    await conBase([[1, 'Robótica'], [2, 'Café']], async ({ sqlite, repository, projection }) => {
        await repository.replaceRankingCache(EVENTO_ID, [remota(1, 1, 4), remota(2, 0, null)], '2026-12-05T11:00:00.000Z');
        insertarValoracion(sqlite, 2, 5, 0);

        const ranking = await projection.getStandRanking(EVENTO_ID);

        const cafe = ranking.find((e) => e.standName === 'Café');
        assert.equal(cafe.ratingCount, 1);
        assert.equal(cafe.averageStars, 5);
        assert.equal(cafe.position, 1);
        // C = (4 + 5) / 2 = 4,5 → Café (1·5 + 5·4,5) / 6 = 4,58 y Robótica (1·4 + 5·4,5) / 6 = 4,42.
        assert.deepEqual(ranking.map((e) => e.bayesianScore), [4.58, 4.42]);
    });
});

test('[US-14b.4] se suma a la media de la caché y no cuenta dos veces una valoración ya subida', async () => {
    await conBase([[1, 'Robótica'], [2, 'Café']], async ({ sqlite, repository, projection }) => {
        await repository.replaceRankingCache(EVENTO_ID, [remota(1, 3, 4), remota(2, 2, 3)], '2026-12-05T11:00:00.000Z');
        insertarValoracion(sqlite, 1, 2, 0); // pendiente: se suma
        insertarValoracion(sqlite, 2, 5, 1); // ya subida: ya está en la caché

        const ranking = await projection.getStandRanking(EVENTO_ID);

        const robotica = ranking.find((e) => e.standName === 'Robótica');
        assert.deepEqual([robotica.ratingCount, robotica.averageStars], [4, 3.5]);
        const cafe = ranking.find((e) => e.standName === 'Café');
        assert.deepEqual([cafe.ratingCount, cafe.averageStars], [2, 3]);
    });
});

test('[US-14b.4] los stands borrados o de otro evento no aparecen; uno sin caché sale sin media', async () => {
    await conBase(
        [[1, 'Robótica'], [2, 'Borrado', EVENTO_ID, '2026-12-05T12:00:00.000Z'], [3, 'Nuevo'], [4, 'Ajeno', OTRO_EVENTO_ID]],
        async ({ repository, projection }) => {
            await repository.replaceRankingCache(EVENTO_ID, [remota(1, 2, 4), remota(2, 5, 5)], '2026-12-05T11:00:00.000Z');

            const ranking = await projection.getStandRanking(EVENTO_ID);

            assert.deepEqual(ranking.map((e) => e.standName), ['Robótica', 'Nuevo']);
            const nuevo = ranking[1];
            assert.deepEqual([nuevo.averageStars, nuevo.ratingCount], [null, 0]);
        },
    );
});

test('[US-14b.4] getLastUpdatedAt: null sin sincronizar y la hora de la última bajada', async () => {
    await conBase([[1, 'Robótica']], async ({ repository, projection }) => {
        assert.equal(await projection.getLastUpdatedAt(EVENTO_ID), null);

        await repository.replaceRankingCache(EVENTO_ID, [remota(1, 1, 4)], '2026-12-05T11:30:00.000Z');

        assert.equal(await projection.getLastUpdatedAt(EVENTO_ID), '2026-12-05T11:30:00.000Z');
        assert.equal(await projection.getLastUpdatedAt(OTRO_EVENTO_ID), null);
    });
});

test('[US-14b.4] getFactionScores devuelve [] (marcador de facciones fuera de la Spec 14b)', async () => {
    await conBase([], async ({ projection }) => {
        assert.deepEqual(await projection.getFactionScores(EVENTO_ID), []);
    });
});
