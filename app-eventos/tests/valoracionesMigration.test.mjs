import assert from 'node:assert/strict';
import test from 'node:test';
import {
  initializeAppDatabase,
  initializeDatabase,
  runMigrations,
} from '../src/database/initializeDatabase.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 14a / TASK-51: migración local nº 18 (event_ratings y códigos CRITICO_* en user_achievements).
// Es `user_version` 17: los comentarios de MIGRATIONS se saltan el 9, así que la «nº 17» es la 16.

const EVENTO = '00000000-0000-4000-8000-000000000001';
const ANA = 'd1000000-0000-4000-8000-000000000001';
const LUIS = 'd1000000-0000-4000-8000-000000000002';

const userVersion = (sqlite) => sqlite.prepare('PRAGMA user_version').get().user_version;

async function runInitialize(database) {
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = false;
  try {
    await initializeAppDatabase(database);
  } finally {
    globalThis.__DEV__ = wasDev;
  }
}

const VERSION_PREVIA = 16;
const VERSION_VALORACIONES = 17;

/** Base justo antes de la migración, con dos logros: uno ya subido y otro pendiente. */
async function createPreviousVersionDatabase() {
  const temp = createTempDatabase('your-way-spec14a-');
  await initializeDatabase(temp.database);
  await runMigrations(temp.database, VERSION_PREVIA);
  assert.equal(userVersion(temp.sqlite), VERSION_PREVIA);
  const tablas = temp.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'event_ratings'").all();
  assert.equal(tablas.length, 0, 'la versión previa aún no tiene event_ratings');
  temp.sqlite.exec(`
    INSERT INTO user_achievements (id, user_id, evento_id, code, unlocked_at, synced) VALUES
      ('a1000000-0000-4000-8000-000000000001', '${ANA}', '${EVENTO}', 'EARLY_BIRD',
       '2026-11-15T10:05:00.000Z', 1),
      ('a1000000-0000-4000-8000-000000000002', '${ANA}', '${EVENTO}', 'EXPERT_CRITIC',
       '2026-11-15T10:30:00.000Z', 0);
  `);
  return temp;
}

const insertEventRating = (sqlite, { id, user = ANA, stars = 5, comment = null }) =>
  sqlite
    .prepare(
      `INSERT INTO event_ratings (id, evento_id, user_id, stars, comment, created_at)
       VALUES (?, ?, ?, ?, ?, '2026-11-15T11:00:00.000Z')`,
    )
    .run(id, EVENTO, user, stars, comment);

test('[US-14a.2] la migración nº 18 crea event_ratings sobre la BD de la versión anterior', async () => {
  const temp = await createPreviousVersionDatabase();
  try {
    await runInitialize(temp.database);

    assert.ok(userVersion(temp.sqlite) >= VERSION_VALORACIONES);
    const columns = temp.sqlite.prepare('PRAGMA table_info(event_ratings)').all();
    assert.deepEqual(
      columns.map((column) => column.name),
      ['id', 'evento_id', 'user_id', 'stars', 'comment', 'created_at', 'synced'],
    );
    const indexes = temp.sqlite.prepare('PRAGMA index_list(event_ratings)').all().map((i) => i.name);
    assert.ok(indexes.includes('idx_event_ratings_synced'));

    insertEventRating(temp.sqlite, { id: 'e1000000-0000-4000-8000-000000000001' });
    const fila = temp.sqlite.prepare('SELECT synced, comment FROM event_ratings').get();
    assert.equal(fila.synced, 0, 'las valoraciones nuevas nacen pendientes de subir');
    assert.equal(fila.comment, null);
  } finally {
    temp.cleanup();
  }
});

test('[US-14a.2] event_ratings rechaza estrellas, comentarios y duplicados inválidos', async () => {
  const temp = await createPreviousVersionDatabase();
  try {
    await runInitialize(temp.database);
    const id = (n) => `e1000000-0000-4000-8000-00000000000${n}`;

    assert.throws(() => insertEventRating(temp.sqlite, { id: id(1), stars: 0 }), /CHECK/);
    assert.throws(() => insertEventRating(temp.sqlite, { id: id(1), stars: 6 }), /CHECK/);
    assert.throws(() => insertEventRating(temp.sqlite, { id: id(1), comment: '' }), /CHECK/);
    assert.throws(
      () => insertEventRating(temp.sqlite, { id: id(1), comment: 'a'.repeat(501) }),
      /CHECK/,
    );

    insertEventRating(temp.sqlite, { id: id(1), comment: 'a'.repeat(500) });
    assert.throws(
      () => insertEventRating(temp.sqlite, { id: id(2), stars: 3 }),
      /UNIQUE/,
      'una valoración por persona y evento',
    );
    insertEventRating(temp.sqlite, { id: id(3), user: LUIS, stars: 3 });
    assert.equal(temp.sqlite.prepare('SELECT COUNT(*) AS n FROM event_ratings').get().n, 2);
  } finally {
    temp.cleanup();
  }
});

test('[US-14a.2] user_achievements acepta CRITICO_* y conserva todas sus filas', async () => {
  const temp = await createPreviousVersionDatabase();
  try {
    await runInitialize(temp.database);

    const filas = temp.sqlite
      .prepare('SELECT id, code, unlocked_at, synced FROM user_achievements ORDER BY id')
      .all()
      .map((fila) => ({ ...fila }));
    assert.deepEqual(filas, [
      {
        id: 'a1000000-0000-4000-8000-000000000001',
        code: 'EARLY_BIRD',
        unlocked_at: '2026-11-15T10:05:00.000Z',
        synced: 1,
      },
      {
        id: 'a1000000-0000-4000-8000-000000000002',
        code: 'EXPERT_CRITIC',
        unlocked_at: '2026-11-15T10:30:00.000Z',
        synced: 0,
      },
    ]);

    const insert = temp.sqlite.prepare(
      `INSERT INTO user_achievements (id, user_id, evento_id, code, unlocked_at)
       VALUES (?, ?, ?, ?, '2026-11-15T11:00:00.000Z')`,
    );
    ['CRITICO_BRONCE', 'CRITICO_PLATA', 'CRITICO_ORO'].forEach((code, index) =>
      insert.run(`a2000000-0000-4000-8000-00000000000${index + 1}`, ANA, EVENTO, code),
    );
    assert.throws(
      () => insert.run('a2000000-0000-4000-8000-000000000009', ANA, EVENTO, 'CODIGO_RARO'),
      /CHECK/,
    );

    const tablas = temp.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'index')")
      .all()
      .map((row) => row.name);
    assert.ok(!tablas.includes('user_achievements_v17'), 'no queda la tabla temporal');
    assert.ok(tablas.includes('idx_user_achievements_synced'));
  } finally {
    temp.cleanup();
  }
});

test('[US-14a.2] inicializar dos veces no repite la migración nº 18', async () => {
  const temp = await createPreviousVersionDatabase();
  try {
    await runInitialize(temp.database);
    insertEventRating(temp.sqlite, { id: 'e1000000-0000-4000-8000-000000000001' });
    const version = userVersion(temp.sqlite);

    await runInitialize(temp.database);

    assert.equal(userVersion(temp.sqlite), version);
    assert.equal(temp.sqlite.prepare('SELECT COUNT(*) AS n FROM event_ratings').get().n, 1);
    assert.equal(temp.sqlite.prepare('SELECT COUNT(*) AS n FROM user_achievements').get().n, 2);
  } finally {
    temp.cleanup();
  }
});
