import assert from 'node:assert/strict';
import test from 'node:test';
import { GamificationRepository } from '../src/database/GamificationRepository.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { PassportRepository } from '../src/database/PassportRepository.ts';
import { NOMBRE_NIVEL_CRITICO } from '../src/domain/gamification/criticoStands.ts';
import { textoProgresoCritico, toPassportViewData } from '../src/domain/gamification/passportData.ts';
import { submitStandRating } from '../src/domain/gamification/submitStandRating.ts';
import { FakeClock, RecordingEventBus } from './gamificationFakes.mjs';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 14b, US-14b.1: el pasaporte con los datos reales de SQLite.

const EVENTO_ID = 'eeeeeeee-0000-4000-8000-000000000015';
const OTRO_EVENTO_ID = 'eeeeeeee-0000-4000-8000-000000000016';
const USER_ID = '850e8400-e29b-41d4-a716-0000000000bb';
const stand = (n) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`;

// --- toPassportViewData (dominio puro) ---

function source(overrides = {}) {
    return {
        eventoId: EVENTO_ID,
        stands: [
            { id: stand(1), name: 'Café', evento_id: EVENTO_ID },
            { id: stand(2), name: 'Robótica', evento_id: EVENTO_ID },
            { id: stand(3), name: 'Borrado', evento_id: EVENTO_ID, deleted_at: '2026-12-01T00:00:00Z' },
            { id: stand(4), name: 'Otro evento', evento_id: OTRO_EVENTO_ID },
        ],
        stamps: [
            { id: 'stamp-1', user_id: USER_ID, stand_id: stand(1), evento_id: EVENTO_ID, scanned_at: '2026-12-05T09:00:00.000Z' },
            { id: 'stamp-2', user_id: USER_ID, stand_id: stand(2), evento_id: EVENTO_ID, scanned_at: '2026-12-05T09:30:00.000Z' },
        ],
        ratings: [{ id: 'r-1', user_id: USER_ID, stand_id: stand(1), stars: 4, created_at: '2026-12-05T10:00:00.000Z' }],
        stampXp: new Map([['stamp-1', 100], ['stamp-2', 100]]),
        xpTotal: 225,
        achievementCodes: [],
        tramos: [],
        ...overrides,
    };
}

test('[US-14b.1] una tarjeta por stand activo del evento, con fecha, XP y estrellas o «sin valorar»', () => {
    const data = toPassportViewData(source());

    assert.equal(data.xpTotal, 225);
    assert.deepEqual(data.sellos, [
        { estado: 'DESBLOQUEADO', standId: stand(1), standName: 'Café', scannedAt: '2026-12-05T09:00:00.000Z', xpGanada: 100, estrellas: 4 },
        { estado: 'DESBLOQUEADO', standId: stand(2), standName: 'Robótica', scannedAt: '2026-12-05T09:30:00.000Z', xpGanada: 100, estrellas: null },
    ]);
    assert.deepEqual(data.sinValorar, [{ id: stand(2), name: 'Robótica' }]);
});

test('[US-14b.1] un stand sin sello sale bloqueado y sin nombre', () => {
    const data = toPassportViewData(source({ stamps: [], ratings: [] }));
    assert.deepEqual(data.sellos, [
        { estado: 'BLOQUEADO', standId: stand(1) },
        { estado: 'BLOQUEADO', standId: stand(2) },
    ]);
    assert.deepEqual(data.sinValorar, []);
});

test('[US-14b.3] el progreso de la insignia usa los stands activos y las insignias guardadas', () => {
    // 1 de 2 stands activos valorado (50 %): plata por porcentaje aunque solo esté guardado el bronce.
    const data = toPassportViewData(source({ achievementCodes: ['CRITICO_BRONCE', 'EARLY_BIRD'] }));
    assert.deepEqual(data.critico, {
        valorados: 1,
        total: 2,
        nivelActual: 'PLATA',
        siguiente: { nivel: 'ORO', faltan: 1 },
    });
});

test('[US-14b.3] texto del bloque de la insignia', () => {
    assert.equal(
        textoProgresoCritico({ valorados: 3, total: 8, nivelActual: 'BRONCE', siguiente: { nivel: 'PLATA', faltan: 1 } }, NOMBRE_NIVEL_CRITICO),
        'Bronce · 3 de 8 valorados · Plata al valorar 1 más',
    );
    assert.equal(
        textoProgresoCritico({ valorados: 0, total: 8, nivelActual: null, siguiente: { nivel: 'BRONCE', faltan: 2 } }, NOMBRE_NIVEL_CRITICO),
        'Sin nivel · 0 de 8 valorados · Bronce al valorar 2 más',
    );
    assert.equal(
        textoProgresoCritico({ valorados: 8, total: 9, nivelActual: 'ORO', siguiente: null }, NOMBRE_NIVEL_CRITICO),
        'Oro · 8 de 9 valorados',
    );
});

// --- PassportRepository + SQLite real ---

test('[US-14b.1] lee de SQLite sellos, XP del sello, XP total y valoraciones; se actualiza tras valorar', async () => {
    const temp = createTempDatabase('your-way-passport-');
    try {
        const wasDev = globalThis.__DEV__;
        globalThis.__DEV__ = false;
        try {
            await initializeAppDatabase(temp.database);
        } finally {
            globalThis.__DEV__ = wasDev;
        }
        const { sqlite } = temp;
        sqlite.prepare(
            `INSERT INTO eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion, updated_at, sync_status)
       VALUES (?, 'Evento', '2026-12-05T09:00:00Z', '2026-12-05T20:00:00Z', 'Sala', NULL, '2026-12-05T09:00:00Z', 'synced')`,
        ).run(EVENTO_ID);
        const insertStand = sqlite.prepare('INSERT INTO stands (id, name, map_x, map_y, evento_id) VALUES (?, ?, 0, 0, ?)');
        insertStand.run(stand(1), 'Robótica', EVENTO_ID);
        insertStand.run(stand(2), 'café', EVENTO_ID);
        sqlite.prepare(
            `INSERT INTO user_stamps (id, user_id, stand_id, evento_id, scanned_at, zone_level_at_scan,
         applied_multiplier, trivia_result, trivia_answered_at, synced)
       VALUES ('stamp-1', ?, ?, ?, '2026-12-05T09:00:00.000Z', NULL, 1, 'SKIPPED', NULL, 0)`,
        ).run(USER_ID, stand(1), EVENTO_ID);
        sqlite.prepare(
            `INSERT INTO xp_transactions (id, user_id, faction_id, evento_id, source_type, reference_id,
         base_xp, multiplier, final_xp, created_at, synced)
       VALUES ('xp-1', ?, NULL, ?, 'STAMP', 'stamp-1', 100, 1, 100, '2026-12-05T09:00:00.000Z', 0)`,
        ).run(USER_ID, EVENTO_ID);

        const repository = new PassportRepository(temp.database);
        const antes = toPassportViewData(await repository.load(USER_ID, EVENTO_ID));
        // Orden por nombre sin distinguir mayúsculas: «café» antes que «Robótica».
        assert.deepEqual(antes.sellos.map((s) => s.estado), ['BLOQUEADO', 'DESBLOQUEADO']);
        assert.equal(antes.sellos[1].xpGanada, 100);
        assert.equal(antes.sellos[1].estrellas, null);
        assert.equal(antes.xpTotal, 100);
        assert.deepEqual(antes.sinValorar, [{ id: stand(1), name: 'Robótica' }]);

        await submitStandRating(
            { repository: new GamificationRepository(temp.database), bus: new RecordingEventBus(), ids: { uuid: () => crypto.randomUUID() }, clock: new FakeClock('2026-12-05T10:00:00.000Z') },
            { userId: USER_ID, standId: stand(1), eventoId: EVENTO_ID, score: 5 },
        );

        const despues = toPassportViewData(await repository.load(USER_ID, EVENTO_ID));
        assert.equal(despues.sellos[1].estrellas, 5);
        assert.equal(despues.xpTotal, 125);
        assert.deepEqual(despues.sinValorar, []);
        assert.equal(despues.critico.nivelActual, 'PLATA'); // 1 de 2 = 50 %
    } finally {
        temp.cleanup();
    }
});