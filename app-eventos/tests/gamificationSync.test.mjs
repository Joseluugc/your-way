import assert from 'node:assert/strict';
import test from 'node:test';
import { GamificationRepository } from '../src/database/GamificationRepository.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import {
  contextoSyncGamification,
  createSyncGamification,
} from '../src/domain/gamification/syncGamification.ts';
import { MAP_SEED_EVENT_IDS } from '../src/domain/map/mapMockData.ts';
import { FakeClock, InMemoryRemote } from './gamificationFakes.mjs';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 14a (TASK-52): caso de uso syncGamification con SQLite real y un remoto en memoria.

const EVENTO = MAP_SEED_EVENT_IDS[0];
const OTRO_EVENTO = MAP_SEED_EVENT_IDS[1];
const ANA = 'd1000000-0000-4000-8000-000000000001';
const LUIS = 'd1000000-0000-4000-8000-000000000002';
const STAND_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const STAND_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const STAND_C = 'cccccccc-0000-4000-8000-00000000000c';
const NOW = '2026-12-04T12:00:00.000Z';
const id = (prefijo, n) => `${prefijo}0000000-0000-4000-8000-00000000000${n}`;

async function withSync(run, { session = true, remote = new InMemoryRemote() } = {}) {
  const temp = createTempDatabase('your-way-sync14a-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = false;
  try {
    await initializeAppDatabase(temp.database);
    const insertStand = temp.sqlite.prepare(
      'INSERT INTO stands (id, name, map_x, map_y, evento_id) VALUES (?, ?, 0, 0, ?)',
    );
    insertStand.run(STAND_A, 'Estand A', EVENTO);
    insertStand.run(STAND_B, 'Estand B', EVENTO);
    insertStand.run(STAND_C, 'Estand C', EVENTO);

    const avisos = [];
    const sesiones = { llamadas: 0 };
    const sync = createSyncGamification({
      repository: new GamificationRepository(temp.database),
      remote,
      clock: new FakeClock(NOW),
      ensureSession: async () => {
        sesiones.llamadas += 1;
        return session;
      },
      warn: (mensaje) => avisos.push(mensaje),
    });
    await run({ sync, remote, sqlite: temp.sqlite, avisos, sesiones });
  } finally {
    globalThis.__DEV__ = wasDev;
    temp.cleanup();
  }
}

function valorarStand(sqlite, n, { user = ANA, stand = STAND_A, stars = 4 } = {}) {
  sqlite
    .prepare(
      `INSERT INTO stand_ratings (id, user_id, stand_id, stars, created_at, synced)
       VALUES (?, ?, ?, ?, ?, 0)`,
    )
    .run(id('5', n), user, stand, stars, `2026-12-04T10:0${n}:00.000Z`);
  return id('5', n);
}

function valorarEvento(sqlite, n, { user = ANA, evento = EVENTO, comment = null } = {}) {
  sqlite
    .prepare(
      `INSERT INTO event_ratings (id, evento_id, user_id, stars, comment, created_at, synced)
       VALUES (?, ?, ?, 5, ?, ?, 0)`,
    )
    .run(id('e', n), evento, user, comment, `2026-12-04T11:0${n}:00.000Z`);
  return id('e', n);
}

const synced = (sqlite, tabla) =>
  Object.fromEntries(
    sqlite.prepare(`SELECT id, synced FROM ${tabla} ORDER BY id`).all().map((f) => [f.id, f.synced]),
  );
const llamadas = (remote, metodo) => remote.calls.filter((c) => c.method === metodo).length;
const ASISTENTE = { eventoId: EVENTO, esOrganizador: false, userId: ANA, rolEvento: 'ATTENDEE' };

test('[US-14a.2] sube stand_ratings y después event_ratings y las deja con synced = 1', async () => {
  await withSync(async ({ sync, remote, sqlite }) => {
    const r1 = valorarStand(sqlite, 1);
    const r2 = valorarStand(sqlite, 2, { stand: STAND_B, stars: 2 });
    const e1 = valorarEvento(sqlite, 1, { comment: 'Muy útil' });

    const resultado = await sync(ASISTENTE);

    assert.deepEqual(synced(sqlite, 'stand_ratings'), { [r1]: 1, [r2]: 1 });
    assert.deepEqual(synced(sqlite, 'event_ratings'), { [e1]: 1 });
    assert.equal(resultado.subidas, 3);
    const orden = remote.calls.map((c) => c.method).filter((m) => m.startsWith('upload'));
    assert.deepEqual(orden, ['uploadStandRatings', 'uploadEventRatings']);
    // Sin `synced` (el remoto lo rechazaría) y sin `evento_id` en stand_ratings.
    assert.deepEqual(
      remote.rows('event_ratings').map((f) => f.comment),
      ['Muy útil'],
    );
    assert.equal(remote.rows('stand_ratings').length, 2);
  });
});

test('[US-14a.2] repetir la subida tras un fallo a mitad no duplica nada', async () => {
  await withSync(async ({ sync, remote, sqlite }) => {
    const r1 = valorarStand(sqlite, 1);
    const e1 = valorarEvento(sqlite, 1);
    remote.failOn('uploadEventRatings');

    await assert.rejects(sync(ASISTENTE), /Fallo simulado/);
    assert.deepEqual(synced(sqlite, 'stand_ratings'), { [r1]: 1 });
    assert.deepEqual(synced(sqlite, 'event_ratings'), { [e1]: 0 }, 'sigue pendiente');

    // Simula que la primera subida llegó al servidor aunque el móvil no lo supo.
    sqlite.prepare('UPDATE stand_ratings SET synced = 0').run();
    await sync(ASISTENTE);

    assert.equal(remote.rows('stand_ratings').length, 1);
    assert.equal(remote.rows('event_ratings').length, 1);
    assert.deepEqual(synced(sqlite, 'stand_ratings'), { [r1]: 1 });
    assert.deepEqual(synced(sqlite, 'event_ratings'), { [e1]: 1 });
  });
});

test('[US-14a.2] una fila rechazada por RLS o CHECK se descarta con aviso y no bloquea al resto', async () => {
  await withSync(async ({ sync, remote, sqlite, avisos }) => {
    const buena = valorarStand(sqlite, 1);
    const rls = valorarStand(sqlite, 2, { stand: STAND_B });
    const fk = valorarStand(sqlite, 3, { stand: STAND_C });
    const check = valorarEvento(sqlite, 1);
    remote.rejectRow(rls, '42501').rejectRow(fk, '23503').rejectRow(check, '23514');

    const resultado = await sync(ASISTENTE);

    assert.deepEqual(synced(sqlite, 'stand_ratings'), { [buena]: 1, [rls]: 1, [fk]: 0 });
    assert.deepEqual(synced(sqlite, 'event_ratings'), { [check]: 1 });
    assert.equal(resultado.subidas, 1);
    assert.equal(resultado.descartadas, 2);
    assert.equal(avisos.length, 2);
    assert.match(avisos[0], /42501/);
    assert.match(avisos[1], /23514/);
    // El 23503 (p. ej. un estand aún no subido) se reintenta en la siguiente sincronización.
    await sync(ASISTENTE);
    assert.equal(llamadas(remote, 'uploadStandRatings'), 2);
    assert.deepEqual(remote.calls.filter((c) => c.method === 'uploadStandRatings')[1].argument.map((f) => f.id), [fk]);
  });
});

test('[US-14a.2] un error de red deja todas las filas pendientes', async () => {
  const remote = new InMemoryRemote({ connected: false });
  await withSync(
    async ({ sync, sqlite }) => {
      const r1 = valorarStand(sqlite, 1);
      await assert.rejects(sync(ASISTENTE), /Sin conexión/);
      assert.deepEqual(synced(sqlite, 'stand_ratings'), { [r1]: 0 });
    },
    { remote },
  );
});

test('[US-14a.2] sin sesión no se llama a Supabase', async () => {
  await withSync(
    async ({ sync, remote, sqlite }) => {
      valorarStand(sqlite, 1);
      const resultado = await sync(ASISTENTE);
      assert.equal(resultado.sinSesion, true);
      assert.deepEqual(remote.calls, []);
    },
    { session: false },
  );
});

test('[US-14a.2] dos llamadas simultáneas hacen una sola subida y repiten al terminar', async () => {
  await withSync(async ({ sync, remote, sqlite, sesiones }) => {
    valorarStand(sqlite, 1);

    const [primera, segunda] = await Promise.all([sync(ASISTENTE), sync(ASISTENTE)]);

    assert.equal(primera, segunda);
    assert.equal(llamadas(remote, 'uploadStandRatings'), 1);
    assert.equal(sesiones.llamadas, 2, 'la segunda petición repite la sincronización');
    assert.equal(llamadas(remote, 'downloadStandRanking'), 2);
  });
});

test('[US-14a.3] reemplaza ranking_cache del evento en una transacción y guarda la hora', async () => {
  const remote = new InMemoryRemote().seed({
    standRanking: [
      { evento_id: EVENTO, stand_id: STAND_A, bayesian_score: 3.9, average_stars: 4, rating_count: 2, stamp_count: 0 },
      { evento_id: EVENTO, stand_id: STAND_B, bayesian_score: 3.8, average_stars: null, rating_count: 0, stamp_count: 0 },
      { evento_id: OTRO_EVENTO, stand_id: STAND_A, bayesian_score: 1, average_stars: 1, rating_count: 1, stamp_count: 0 },
    ],
  });
  await withSync(
    async ({ sync, sqlite }) => {
      const insert = sqlite.prepare(
        `INSERT INTO ranking_cache (evento_id, stand_id, score, rating_count, average, stamp_count)
         VALUES (?, ?, ?, ?, ?, 0)`,
      );
      insert.run(EVENTO, 'stand-antiguo', 5, 9, 5);
      insert.run(OTRO_EVENTO, STAND_B, 2, 1, 2);

      const resultado = await sync(ASISTENTE);

      assert.equal(resultado.rankingActualizado, true);
      const cache = sqlite
        .prepare('SELECT evento_id, stand_id, score, rating_count, average FROM ranking_cache ORDER BY evento_id, stand_id')
        .all()
        .map((f) => ({ ...f }));
      assert.deepEqual(cache, [
        { evento_id: EVENTO, stand_id: STAND_A, score: 3.9, rating_count: 2, average: 4 },
        { evento_id: EVENTO, stand_id: STAND_B, score: 3.8, rating_count: 0, average: null },
        { evento_id: OTRO_EVENTO, stand_id: STAND_B, score: 2, rating_count: 1, average: 2 },
      ]);
      const estado = sqlite
        .prepare('SELECT last_synced_at FROM local_sync_state WHERE scope = ?')
        .get(`gamification_ranking:${EVENTO}`);
      assert.equal(estado.last_synced_at, NOW);
    },
    { remote },
  );
});

test('[US-14a.3] si falla la bajada del ranking, la caché anterior sigue intacta', async () => {
  await withSync(async ({ sync, remote, sqlite }) => {
    sqlite
      .prepare(
        `INSERT INTO ranking_cache (evento_id, stand_id, score, rating_count, average, stamp_count)
         VALUES (?, ?, 4.2, 3, 4.5, 0)`,
      )
      .run(EVENTO, STAND_A);
    remote.failOn('downloadStandRanking');

    await assert.rejects(sync(ASISTENTE), /Fallo simulado/);

    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ranking_cache').get().n, 1);
    assert.equal(
      sqlite.prepare("SELECT COUNT(*) AS n FROM local_sync_state WHERE scope LIKE 'gamification_ranking:%'").get().n,
      0,
    );
  });
});

test('[US-14a.3] el organizador baja las event_ratings de su evento sin duplicarlas', async () => {
  const deOtros = [
    { id: id('f', 1), evento_id: EVENTO, user_id: LUIS, stars: 3, comment: 'Bien', created_at: NOW },
    { id: id('f', 2), evento_id: EVENTO, user_id: ANA, stars: 5, comment: null, created_at: NOW },
  ];
  const remote = new InMemoryRemote().seed({ eventRatings: deOtros });
  await withSync(
    async ({ sync, sqlite }) => {
      await sync({ eventoId: EVENTO, esOrganizador: true, userId: null, rolEvento: null });
      await sync({ eventoId: EVENTO, esOrganizador: true, userId: null, rolEvento: null });

      const filas = sqlite
        .prepare('SELECT id, user_id, comment, synced FROM event_ratings ORDER BY id')
        .all()
        .map((f) => ({ ...f }));
      assert.deepEqual(filas, [
        { id: id('f', 1), user_id: LUIS, comment: 'Bien', synced: 1 },
        { id: id('f', 2), user_id: ANA, comment: null, synced: 1 },
      ]);
    },
    { remote },
  );
});

test('[US-14a.3] un asistente no baja valoraciones individuales y sin evento no se baja nada', async () => {
  await withSync(async ({ sync, remote, sqlite }) => {
    await sync(ASISTENTE);
    assert.equal(llamadas(remote, 'downloadEventRatings'), 0);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM event_ratings').get().n, 0);

    await sync({ eventoId: null, esOrganizador: false, userId: null, rolEvento: null });
    assert.equal(llamadas(remote, 'downloadStandRanking'), 1, 'solo la primera, con evento');
  });
});

test('[US-14a.3] contextoSyncGamification: evento del USER o evento activo del ADMIN', () => {
  const eventos = [
    { id: EVENTO, organizador_id: 'admin-1', finalizado_at: null, deleted_at: null },
    { id: OTRO_EVENTO, organizador_id: 'admin-2', finalizado_at: NOW, deleted_at: null },
  ];
  const usuario = (evento) => ({ id: ANA, nombre: 'Ana', email: 'a@x', rol: 'USER', evento });
  const admin = (adminId) => ({ id: adminId, nombre: 'Elena', email: 'e@x', rol: 'ADMIN', evento: null });

  assert.deepEqual(contextoSyncGamification(null, eventos), {
    eventoId: null,
    esOrganizador: false,
    userId: null,
    rolEvento: null,
  });
  assert.deepEqual(
    contextoSyncGamification(usuario({ id: EVENTO, titulo: 'Demo', rol: 'ATTENDEE' }), eventos),
    { eventoId: EVENTO, esOrganizador: false, userId: ANA, rolEvento: 'ATTENDEE' },
  );
  assert.deepEqual(contextoSyncGamification(usuario(null), eventos), {
    eventoId: null,
    esOrganizador: false,
    userId: null,
    rolEvento: null,
  });
  assert.deepEqual(contextoSyncGamification(admin('admin-1'), eventos), {
    eventoId: EVENTO,
    esOrganizador: true,
    userId: null,
    rolEvento: null,
  });
  assert.deepEqual(
    contextoSyncGamification(admin('admin-2'), eventos),
    { eventoId: null, esOrganizador: false, userId: null, rolEvento: null },
    'un evento finalizado ya no es el activo',
  );
});

// Spec 13: intentos de reto. Se suben solo los cerrados, una vez, y no se bajan.
function intentar(sqlite, n, { enCurso = 0, resultado = 'FALLADO', user = ANA } = {}) {
  sqlite
    .prepare(
      `INSERT INTO reto_intentos (id, reto_id, stand_id, evento_id, user_id, resultado, aciertos,
         puntuacion, created_at, en_curso, synced)
       VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, 0)`,
    )
    .run(id('7', n), id('6', 1), STAND_A, EVENTO, user, resultado, `2026-12-04T09:0${n}:00.000Z`, enCurso);
  return id('7', n);
}

test('[US-13.4] sube los intentos de reto cerrados y deja en local los que siguen en curso', async () => {
  await withSync(async ({ sync, remote, sqlite }) => {
    const cerrado = intentar(sqlite, 1);
    const superado = intentar(sqlite, 2, { resultado: 'SUPERADO' });
    const enCurso = intentar(sqlite, 3, { enCurso: 1, resultado: 'ABANDONADO' });

    const resultado = await sync(ASISTENTE);

    assert.deepEqual(synced(sqlite, 'reto_intentos'), { [cerrado]: 1, [superado]: 1, [enCurso]: 0 });
    assert.equal(resultado.subidas, 2);
    assert.deepEqual(
      remote.rows('reto_intentos').map((f) => f.id).sort(),
      [cerrado, superado].sort(),
    );
    assert.ok(!('synced' in remote.rows('reto_intentos')[0]));

    // Al cerrarse, el intento vuelve a la cola y se sube una sola vez.
    sqlite.prepare(`UPDATE reto_intentos SET en_curso = 0 WHERE id = ?`).run(enCurso);
    await sync(ASISTENTE);
    await sync(ASISTENTE);
    assert.equal(remote.rows('reto_intentos').length, 3);
    assert.equal(llamadas(remote, 'uploadRetoIntentos'), 2);
  });
});

test('[US-13.4] un intento rechazado por RLS se descarta con aviso', async () => {
  await withSync(async ({ sync, remote, sqlite, avisos }) => {
    const rechazado = intentar(sqlite, 1);
    remote.rejectRow(rechazado, '42501');

    const resultado = await sync(ASISTENTE);

    assert.deepEqual(synced(sqlite, 'reto_intentos'), { [rechazado]: 1 });
    assert.equal(resultado.descartadas, 1);
    assert.match(avisos[0], /^Intento .* rechazado por el servidor \(42501\)/);
  });
});
// Spec 12 (US-12.7): el premio de salida cuenta los sellos del servidor, así que se suben.
function sellar(sqlite, n, { user = ANA, stand = STAND_A } = {}) {
  sqlite
    .prepare(
      `INSERT INTO user_stamps (id, user_id, stand_id, evento_id, scanned_at, zone_level_at_scan,
         applied_multiplier, trivia_result, trivia_answered_at, synced)
       VALUES (?, ?, ?, ?, ?, NULL, 1, 'SKIPPED', NULL, 0)`,
    )
    .run(id('3', n), user, stand, EVENTO, `2026-12-04T08:0${n}:00.000Z`);
  return id('3', n);
}

test('[US-12.7] sube los sellos pendientes antes que el resto y no los repite', async () => {
  await withSync(async ({ sync, remote, sqlite }) => {
    const s1 = sellar(sqlite, 1);
    const s2 = sellar(sqlite, 2, { stand: STAND_B });
    valorarStand(sqlite, 1);

    const resultado = await sync(ASISTENTE);

    assert.deepEqual(synced(sqlite, 'user_stamps'), { [s1]: 1, [s2]: 1 });
    assert.equal(resultado.subidas, 3);
    const orden = remote.calls.map((c) => c.method).filter((m) => m.startsWith('upload'));
    assert.deepEqual(orden, ['uploadUserStamps', 'uploadStandRatings']);
    const subido = remote.rows('user_stamps').find((f) => f.id === s1);
    assert.equal(subido.trivia_result, 'SKIPPED');
    assert.ok(!('synced' in subido));

    await sync(ASISTENTE);
    assert.equal(llamadas(remote, 'uploadUserStamps'), 1);
  });
});

test('[US-12.7] el mismo sello subido con otro id cuenta como confirmado; uno rechazado se descarta', async () => {
  const remote = new InMemoryRemote();
  await remote.uploadUserStamps([
    { id: id('9', 1), user_id: ANA, stand_id: STAND_A, evento_id: EVENTO, scanned_at: NOW },
  ]);
  await withSync(
    async ({ sync, sqlite, avisos }) => {
      const duplicado = sellar(sqlite, 1);
      const rechazado = sellar(sqlite, 2, { stand: STAND_B });
      remote.rejectRow(rechazado, '42501');

      const resultado = await sync(ASISTENTE);

      assert.deepEqual(synced(sqlite, 'user_stamps'), { [duplicado]: 1, [rechazado]: 1 });
      assert.equal(remote.rows('user_stamps').length, 1);
      assert.equal(resultado.descartadas, 1);
      assert.match(avisos[0], /^Sello .* rechazado por el servidor \(42501\)/);
    },
    { remote },
  );
});
