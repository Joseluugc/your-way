import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { OrganizerDashboardRepository } from '../src/database/OrganizerDashboardRepository.ts';
import { DEMO_EVENTO, DEMO_STANDS, DEMO_USERS, DEMO_ZONES } from '../src/database/demoSeedData.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// US-01.3: el Resumen solo cuenta los datos del evento activo, aunque la base local guarde
// también los de otros eventos (otras cuentas que usaron el dispositivo).

const OTRO_EVENTO = 'eeeeeeee-0000-4000-8000-0000000000aa';
const OTRO_STAND = 'bbbbbbbb-0000-4000-8000-0000000000aa';
const OTRA_SALA = 'cccccccc-0000-4000-8000-0000000000aa';
const OTRO_USUARIO = 'aaaaaaaa-0000-4000-8000-0000000000aa';

/** Base con la demo (desarrollo) y un segundo evento con un stand, una sala y un usuario. */
async function conBase(prueba) {
  const temp = createTempDatabase('your-way-resumen-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = true;
  try {
    await initializeAppDatabase(temp.database);
    temp.sqlite.exec(`
      INSERT INTO eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, updated_at, sync_status)
        VALUES ('${OTRO_EVENTO}', 'Otro', '2026-12-01T10:00:00Z', '2026-12-01T12:00:00Z', 'Sala',
                '2026-12-01T10:00:00Z', 'synced');
      INSERT INTO users (id, name, email, role, evento_id)
        VALUES ('${OTRO_USUARIO}', 'Otra', 'otra@t.com', 'ATTENDEE', '${OTRO_EVENTO}');
      INSERT INTO zones (id, name, max_capacity, evento_id) VALUES ('${OTRA_SALA}', 'Sala ajena', 10, '${OTRO_EVENTO}');
      INSERT INTO stands (id, name, map_x, map_y, evento_id) VALUES ('${OTRO_STAND}', 'Stand ajeno', 1, 1, '${OTRO_EVENTO}');
      INSERT INTO access_logs (id, zone_id, action, timestamp)
        VALUES ('dddddddd-0000-4000-8000-0000000000aa', '${OTRA_SALA}', 'ENTRY', '2026-12-01T10:00:00Z');
      INSERT INTO leads (id, evento_id, scanner_user_id, scanned_user_id)
        VALUES ('ffffffff-0000-4000-8000-0000000000aa', '${OTRO_EVENTO}', '${OTRO_USUARIO}', '${OTRO_USUARIO}');
    `);
    await prueba({ sqlite: temp.sqlite, repository: new OrganizerDashboardRepository(temp.database) });
  } finally {
    globalThis.__DEV__ = wasDev;
    temp.cleanup();
  }
}

/** Sello de `user_stamps` (la tabla que escribe el escáner). */
function sellar(sqlite, n, userId, standId, eventoId, synced = 0) {
  sqlite
    .prepare(
      `INSERT INTO user_stamps (id, user_id, stand_id, evento_id, scanned_at, applied_multiplier, trivia_result, synced)
       VALUES (?, ?, ?, ?, '2026-12-05T10:00:00Z', 1, 'SKIPPED', ?)`,
    )
    .run(`99999999-0000-4000-8000-${String(n).padStart(12, '0')}`, userId, standId, eventoId, synced);
}

/** Fila de `ranking_cache` bajada de la RPC `ranking_stands` (cuenta los sellos del servidor). */
function cachear(sqlite, standId, stampCount) {
  sqlite
    .prepare(
      `INSERT INTO ranking_cache (evento_id, stand_id, score, rating_count, average, stamp_count)
       VALUES (?, ?, 0, 0, NULL, ?)`,
    )
    .run(DEMO_EVENTO.id, standId, stampCount);
}

test('[US-01.3] sin evento activo el Resumen está vacío', async () => {
  await conBase(async ({ repository }) => {
    const stats = await repository.getStats(null);
    assert.equal(stats.totalUsers, 0);
    assert.equal(stats.totalStands, 0);
    assert.equal(stats.totalLeads, 0);
    assert.equal(stats.totalStamps, 0);
    assert.deepEqual(stats.zones, []);
  });
});

test('[US-01.3] solo cuenta usuarios, salas, accesos y leads del evento', async () => {
  await conBase(async ({ repository }) => {
    const demo = await repository.getStats(DEMO_EVENTO.id);
    const otro = await repository.getStats(OTRO_EVENTO);

    assert.ok(demo.totalUsers >= DEMO_USERS.length);
    assert.ok(!demo.zones.some((zone) => zone.id === OTRA_SALA));
    assert.ok(DEMO_ZONES.every((sala) => demo.zones.some((zone) => zone.id === sala.id)));

    assert.equal(otro.totalUsers, 1);
    assert.equal(otro.totalLeads, 1);
    assert.deepEqual(otro.zones.map((zone) => [zone.id, zone.currentCapacity]), [[OTRA_SALA, 1]]);
    assert.deepEqual(otro.stands.map((stand) => stand.id), [OTRO_STAND]);
  });
});

test('[US-01.3] ESTANDS excluye los borrados y los de otros eventos', async () => {
  await conBase(async ({ sqlite, repository }) => {
    const antes = await repository.getStats(DEMO_EVENTO.id);
    sqlite.prepare('UPDATE stands SET deleted_at = ? WHERE id = ?').run('2026-12-05T10:00:00Z', DEMO_STANDS[0].id);

    const stats = await repository.getStats(DEMO_EVENTO.id);

    assert.equal(stats.totalStands, antes.totalStands - 1);
    assert.equal(stats.stands.length, stats.totalStands);
    assert.ok(!stats.stands.some((stand) => stand.id === DEMO_STANDS[0].id || stand.id === OTRO_STAND));
  });
});

test('[US-01.3] SELLOS cuenta user_stamps del evento, en total y por estand', async () => {
  await conBase(async ({ sqlite, repository }) => {
    const antes = await repository.getStats(DEMO_EVENTO.id);
    sellar(sqlite, 1, DEMO_USERS[0].id, DEMO_STANDS[1].id, DEMO_EVENTO.id);
    sellar(sqlite, 2, DEMO_USERS[1].id, DEMO_STANDS[1].id, DEMO_EVENTO.id);
    sellar(sqlite, 3, OTRO_USUARIO, OTRO_STAND, OTRO_EVENTO);
    // La tabla antigua `stamps` ya no cuenta.
    sqlite
      .prepare('INSERT INTO stamps (id, user_id, stand_id) VALUES (?, ?, ?)')
      .run('99999999-0000-4000-8000-0000000000ff', DEMO_USERS[2].id, DEMO_STANDS[2].id);

    const stats = await repository.getStats(DEMO_EVENTO.id);

    assert.equal(stats.totalStamps, antes.totalStamps + 2);
    const porStand = (id) => stats.stands.find((stand) => stand.id === id)?.stampCount;
    const antesPorStand = (id) => antes.stands.find((stand) => stand.id === id)?.stampCount;
    assert.equal(porStand(DEMO_STANDS[1].id), antesPorStand(DEMO_STANDS[1].id) + 2);
    assert.equal(porStand(DEMO_STANDS[2].id), antesPorStand(DEMO_STANDS[2].id));
    assert.equal((await repository.getStats(OTRO_EVENTO)).totalStamps, 1);
  });
});

test('[US-01.3] SELLOS usa el recuento del servidor más los sellos de este móvil sin subir', async () => {
  await conBase(async ({ sqlite, repository }) => {
    // En el servidor hay 3 sellos en AI & Data Lab (de otros móviles) y 1 en Tech Solutions.
    for (const stand of DEMO_STANDS) cachear(sqlite, stand.id, 0);
    sqlite.prepare('UPDATE ranking_cache SET stamp_count = 3 WHERE stand_id = ?').run(DEMO_STANDS[1].id);
    sqlite.prepare('UPDATE ranking_cache SET stamp_count = 1 WHERE stand_id = ?').run(DEMO_STANDS[0].id);
    // Este móvil: uno ya subido (incluido en el recuento), uno rechazado y descartado (synced = 1,
    // no está en el servidor) y uno pendiente de subir.
    sellar(sqlite, 1, DEMO_USERS[0].id, DEMO_STANDS[1].id, DEMO_EVENTO.id, 1);
    sellar(sqlite, 2, DEMO_USERS[1].id, DEMO_STANDS[2].id, DEMO_EVENTO.id, 1);
    sellar(sqlite, 3, DEMO_USERS[2].id, DEMO_STANDS[0].id, DEMO_EVENTO.id, 0);

    const stats = await repository.getStats(DEMO_EVENTO.id);

    const porStand = (id) => stats.stands.find((stand) => stand.id === id)?.stampCount;
    assert.equal(porStand(DEMO_STANDS[1].id), 3);
    assert.equal(porStand(DEMO_STANDS[2].id), 0);
    assert.equal(porStand(DEMO_STANDS[0].id), 2);
    assert.equal(stats.totalStamps, stats.stands.reduce((total, stand) => total + stand.stampCount, 0));
  });
});

test('[US-01.3] la migración asigna su evento a los usuarios demo y a los dueños de stands', async () => {
  await conBase(async ({ sqlite }) => {
    const sinEvento = sqlite
      .prepare(`SELECT COUNT(*) AS total FROM users WHERE id IN (${DEMO_USERS.map(() => '?').join(',')}) AND evento_id IS NOT ?`)
      .get(...DEMO_USERS.map((user) => user.id), DEMO_EVENTO.id);
    assert.equal(sinEvento.total, 0);
  });
});
