import assert from 'node:assert/strict';
import test from 'node:test';
import { GamificationRepository } from '../src/database/GamificationRepository.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { RatingError } from '../src/domain/gamification/rating.ts';
import { submitStandRating } from '../src/domain/gamification/submitStandRating.ts';
import { FakeClock, RecordingEventBus } from './gamificationFakes.mjs';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 14b, US-14b.2 y US-14b.3: valorar un stand sellado (sin XP, Spec 17) e insignia por niveles.

// Evento propio sin stands del seed, para controlar el total de stands.
const EVENTO_ID = 'eeeeeeee-0000-4000-8000-000000000014';
const USER_ID = '850e8400-e29b-41d4-a716-0000000000aa';
const NOW = '2026-12-05T10:00:00.000Z';
const standId = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
let idCounter = 0;
const ids = { uuid: () => `00000000-0000-4000-8000-${String((idCounter += 1)).padStart(12, '0')}` };

async function withDatabase({ stands, sellados }, run) {
    const temp = createTempDatabase('your-way-submit-rating-');
    try {
        const wasDev = globalThis.__DEV__;
        globalThis.__DEV__ = false;
        try {
            await initializeAppDatabase(temp.database);
        } finally {
            globalThis.__DEV__ = wasDev;
        }
        temp.sqlite.prepare(
            `INSERT INTO eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion, updated_at, sync_status)
       VALUES (?, 'Evento de prueba', '2026-12-05T09:00:00Z', '2026-12-05T20:00:00Z', 'Sala', NULL, ?, 'synced')`,
        ).run(EVENTO_ID, NOW);
        const insertStand = temp.sqlite.prepare(
            'INSERT INTO stands (id, name, map_x, map_y, evento_id) VALUES (?, ?, 0, 0, ?)',
        );
        const insertStamp = temp.sqlite.prepare(
            `INSERT INTO user_stamps (
         id, user_id, stand_id, evento_id, scanned_at, zone_level_at_scan,
         applied_multiplier, trivia_result, trivia_answered_at, synced
       ) VALUES (?, ?, ?, ?, ?, NULL, 1, 'SKIPPED', NULL, 0)`,
        );
        for (let n = 1; n <= stands; n += 1) {
            insertStand.run(standId(n), `Stand ${n}`, EVENTO_ID);
            if (n <= sellados) insertStamp.run(`stamp-${n}`, USER_ID, standId(n), EVENTO_ID, NOW);
        }
        const bus = new RecordingEventBus();
        const deps = {
            repository: new GamificationRepository(temp.database),
            bus,
            ids,
            clock: new FakeClock(NOW),
        };
        const valorar = (n, score = 4) =>
            submitStandRating(deps, { userId: USER_ID, standId: standId(n), eventoId: EVENTO_ID, score });
        await run({ valorar, bus, sqlite: temp.sqlite });
    } finally {
        temp.cleanup();
    }
}

const count = (sqlite, sql) => sqlite.prepare(sql).get().n;

test('[US-14b.2] guarda la valoración sin XP, con synced = 0, y publica StandRatingSubmitted', async () => {
    await withDatabase({ stands: 8, sellados: 1 }, async ({ valorar, bus, sqlite }) => {
        const result = await valorar(1, 5);

        const rating = sqlite.prepare('SELECT * FROM stand_ratings').get();
        assert.deepEqual([rating.stand_id, rating.stars, rating.synced], [standId(1), 5, 0]);
        assert.equal(count(sqlite, 'SELECT COUNT(*) AS n FROM xp_transactions'), 0);
        assert.deepEqual(bus.payloadsOf('StandRatingSubmitted'), [{
            v: 1,
            ratingId: result.rating.id,
            userId: USER_ID,
            standId: standId(1),
            eventoId: EVENTO_ID,
            stars: 5,
            submittedAt: NOW,
        }]);
        assert.deepEqual(result.nivelesNuevos, []);
    });
});

test('[US-14b.2] ante un RatingError no se crea ninguna fila ni se publica nada', async () => {
    await withDatabase({ stands: 2, sellados: 1 }, async ({ valorar, bus, sqlite }) => {
        await assert.rejects(valorar(2), (error) => error instanceof RatingError && error.code === 'STAND_NOT_STAMPED');
        await assert.rejects(valorar(1, 6), (error) => error instanceof RatingError && error.code === 'SCORE_OUT_OF_RANGE');
        await valorar(1);
        await assert.rejects(valorar(1), (error) => error instanceof RatingError && error.code === 'ALREADY_RATED');

        assert.equal(count(sqlite, 'SELECT COUNT(*) AS n FROM stand_ratings'), 1);
        assert.equal(count(sqlite, 'SELECT COUNT(*) AS n FROM xp_transactions'), 0);
        assert.equal(bus.payloadsOf('StandRatingSubmitted').length, 1);
    });
});

test('[US-14b.3] con 8 stands: bronce en la 2.ª, plata en la 4.ª y oro en la 8.ª, sin XP de insignia', async () => {
    await withDatabase({ stands: 8, sellados: 8 }, async ({ valorar, bus, sqlite }) => {
        const ganados = [];
        for (let n = 1; n <= 8; n += 1) {
            const { nivelesNuevos } = await valorar(n);
            for (const nivel of nivelesNuevos) ganados.push(`${nivel}@${n}`);
        }
        assert.deepEqual(ganados, ['BRONCE@2', 'PLATA@4', 'ORO@8']);

        const codes = sqlite
            .prepare('SELECT code, synced FROM user_achievements ORDER BY code')
            .all()
            .map((row) => `${row.code}:${row.synced}`);
        assert.deepEqual(codes, ['CRITICO_BRONCE:0', 'CRITICO_ORO:0', 'CRITICO_PLATA:0']);
        assert.equal(count(sqlite, "SELECT COUNT(*) AS n FROM xp_transactions"), 0);
        assert.equal(bus.payloadsOf('HapticFeedbackRequested').filter((p) => p.kind === 'ACHIEVEMENT_UNLOCKED').length, 3);
        // [US-17.5] Un aviso flotante por nivel nuevo.
        assert.deepEqual(bus.payloadsOf('RecompensaConseguida').map((p) => p.detalle), [
            'Crítico de stands: Bronce',
            'Crítico de stands: Plata',
            'Crítico de stands: Oro',
        ]);
    });
});

test('[US-14b.3] con 1 stand, su valoración da los tres niveles a la vez', async () => {
    await withDatabase({ stands: 1, sellados: 1 }, async ({ valorar, sqlite }) => {
        const { nivelesNuevos } = await valorar(1);
        assert.deepEqual(nivelesNuevos, ['BRONCE', 'PLATA', 'ORO']);
        assert.equal(count(sqlite, 'SELECT COUNT(*) AS n FROM user_achievements'), 3);
    });
});

test('[US-14b.3] tras el oro, añadir un stand no quita niveles ni repite insignias', async () => {
    await withDatabase({ stands: 2, sellados: 2 }, async ({ valorar, sqlite }) => {
        await valorar(1);
        await valorar(2);
        sqlite.prepare('INSERT INTO stands (id, name, map_x, map_y, evento_id) VALUES (?, ?, 0, 0, ?)').run(standId(3), 'Stand 3', EVENTO_ID);
        sqlite.prepare(
            `INSERT INTO user_stamps (id, user_id, stand_id, evento_id, scanned_at, zone_level_at_scan,
         applied_multiplier, trivia_result, trivia_answered_at, synced)
       VALUES ('stamp-3', ?, ?, ?, ?, NULL, 1, 'SKIPPED', NULL, 0)`,
        ).run(USER_ID, standId(3), EVENTO_ID, NOW);

        const { nivelesNuevos } = await valorar(3);
        assert.deepEqual(nivelesNuevos, []);
        assert.equal(count(sqlite, 'SELECT COUNT(*) AS n FROM user_achievements'), 3);
    });
});