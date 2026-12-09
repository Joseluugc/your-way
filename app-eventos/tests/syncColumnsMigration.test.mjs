import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEMO_ACCESS_LOGS,
  DEMO_NFC_TAGS,
  DEMO_STANDS,
  DEMO_USERS,
  DEMO_ZONES,
} from '../src/database/demoSeedData.ts';
import {
  initializeAppDatabase,
  initializeDatabase,
  runMigrations,
} from '../src/database/initializeDatabase.ts';
import { calculateZoneOccupancy } from '../src/domain/map/calculateZoneOccupancy.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// TASK-15: migración 8 (columnas de sincronización y paso a UUID del seed antiguo).

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TRANSACTIONAL_TABLES = ['stamps', 'ratings', 'leads', 'access_logs'];
const TABLES_WITH_ID = ['users', 'zones', 'stands', ...TRANSACTIONAL_TABLES];
const ANA = 'd1000000-0000-4000-8000-000000000001';
const CARLOS = 'd1000000-0000-4000-8000-000000000010';
const PABELLON = 'd2000000-0000-4000-8000-000000000001';
const TECH_SOLUTIONS = 'd3000000-0000-4000-8000-000000000001';
const AI_LAB = 'd3000000-0000-4000-8000-000000000002';

async function runInitialize(database, dev = false) {
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = dev;
  try {
    await initializeAppDatabase(database);
  } finally {
    globalThis.__DEV__ = wasDev;
  }
}

const count = (sqlite, sql, ...parameters) => sqlite.prepare(sql).get(...parameters).n;

/**
 * Base en versión 2 con el seed local antiguo (commit 549f0a52): IDs como `user-attendee-1`,
 * `zone-vip` o `stand-tech`. Las migraciones 3 y 4 asignan evento a los estands y copian
 * `stamps`/`ratings` a las tablas de gamificación con los mismos IDs.
 */
async function createLegacySeedDatabase() {
  const temp = createTempDatabase('your-way-task15-');
  await initializeDatabase(temp.database);
  await runMigrations(temp.database, 2);
  temp.sqlite.exec(`
    INSERT INTO users (id, name, email, role, company) VALUES
      ('user-attendee-1', 'Ana Gómez', 'ana@event.com', 'ATTENDEE', NULL),
      ('user-attendee-2', 'Luis Martín', 'luis@event.com', 'ATTENDEE', NULL),
      ('user-vip-1', 'María López', 'maria@event.com', 'VIP', NULL),
      ('user-staff-1', 'Organización Your Way', 'staff@event.com', 'STAFF', 'Your Way'),
      ('user-exhibitor-1', 'Carlos Ruiz', 'carlos@event.com', 'EXHIBITOR', 'Tech Solutions');
    INSERT INTO zones (id, name, max_capacity, current_capacity, required_role) VALUES
      ('zone-auditorium', 'Auditorio Principal', 200, 45, 'ATTENDEE'),
      ('zone-vip', 'Zona VIP & Lounge', 50, 12, 'VIP');
    INSERT INTO stands (id, name, owner_id, map_x, map_y) VALUES
      ('stand-tech', 'Tech Solutions', 'user-exhibitor-1', 10.5, 20.0),
      ('stand-ai', 'AI & Data Lab', 'user-exhibitor-1', 30.0, 45.0);
    INSERT INTO nfc_tags (uid, type, user_id, stand_id, zone_id) VALUES
      ('tag-user-ana', 'USER_WRISTBAND', 'user-attendee-1', NULL, NULL),
      ('tag-stand-tech', 'STAND_POINT', NULL, 'stand-tech', NULL),
      ('tag-zone-auditorium', 'ZONE_CHECKPOINT', NULL, NULL, 'zone-auditorium');
    INSERT INTO stamps (id, user_id, stand_id) VALUES
      ('stamp-1', 'user-attendee-1', 'stand-tech'),
      ('stamp-2', 'user-vip-1', 'stand-tech'),
      ('stamp-3', 'user-attendee-2', 'stand-ai');
    INSERT INTO ratings (id, user_id, stand_id, score) VALUES
      ('rating-1', 'user-attendee-1', 'stand-tech', 5),
      ('rating-2', 'user-vip-1', 'stand-tech', 4),
      ('rating-3', 'user-attendee-2', 'stand-ai', 5);
    INSERT INTO leads (id, scanner_user_id, scanned_user_id) VALUES
      ('lead-1', 'user-exhibitor-1', 'user-attendee-1'),
      ('lead-2', 'user-exhibitor-1', 'user-vip-1');
    INSERT INTO access_logs (id, user_id, zone_id, action) VALUES
      ('access-1', 'user-attendee-1', 'zone-auditorium', 'ENTRY'),
      ('access-2', 'user-vip-1', 'zone-vip', 'ENTRY');
  `);
  await runMigrations(temp.database, 7);
  return temp;
}

function assertAllIdsAreUuid(sqlite) {
  for (const table of TABLES_WITH_ID) {
    for (const { id } of sqlite.prepare(`SELECT id FROM ${table}`).all()) {
      assert.match(id, UUID_V4, `${table}.id = ${id} no es un UUID v4`);
    }
  }
}

test('[US-06.1] stamps, ratings, leads y access_logs tienen updated_at, deleted_at y sync_status', async () => {
  const temp = createTempDatabase('your-way-task15-');
  try {
    await runInitialize(temp.database);

    for (const table of TRANSACTIONAL_TABLES) {
      const columns = temp.sqlite.prepare(`PRAGMA table_info(${table})`).all();
      const names = columns.map((column) => column.name);
      assert.ok(names.includes('updated_at'), `${table} sin updated_at`);
      assert.ok(names.includes('deleted_at'), `${table} sin deleted_at`);
      assert.ok(names.includes('sync_status'), `${table} sin sync_status`);
      assert.ok(!names.includes('is_synced'), `${table} no debe usar is_synced`);
    }

    temp.sqlite.exec(`
      INSERT INTO users (id, name, email) VALUES ('${ANA}', 'Ana', 'ana@test.com');
      INSERT INTO leads (id, scanner_user_id, scanned_user_id)
        VALUES ('e3000000-0000-4000-8000-0000000000aa', '${ANA}', '${ANA}');
    `);
    assert.equal(
      temp.sqlite.prepare("SELECT sync_status FROM leads WHERE id = 'e3000000-0000-4000-8000-0000000000aa'").get()
        .sync_status,
      'pending',
      'las filas nuevas nacen pendientes',
    );
    assert.throws(
      () => temp.sqlite.exec("UPDATE leads SET sync_status = 'PENDING'"),
      /CHECK/,
      "sync_status solo admite 'pending' | 'synced'",
    );
  } finally {
    temp.cleanup();
  }
});

test('[US-06.1] los IDs del seed antiguo pasan a UUID v4 fijos y se conservan las filas', async () => {
  const temp = await createLegacySeedDatabase();
  try {
    const counts = Object.fromEntries(
      [...TABLES_WITH_ID, 'nfc_tags', 'user_stamps', 'stand_ratings'].map((table) => [
        table,
        count(temp.sqlite, `SELECT COUNT(*) AS n FROM ${table}`),
      ]),
    );

    await runInitialize(temp.database);

    // La migración 8 (TASK-15) está aplicada; puede haber migraciones posteriores.
    assert.ok(temp.sqlite.prepare('PRAGMA user_version').get().user_version >= 8);
    for (const [table, n] of Object.entries(counts)) {
      assert.equal(count(temp.sqlite, `SELECT COUNT(*) AS n FROM ${table}`), n, `${table} perdió filas`);
    }
    assertAllIdsAreUuid(temp.sqlite);
    assert.deepEqual(temp.sqlite.prepare('PRAGMA foreign_key_check').all(), []);

    // UUID fijos: los de la demo para usuarios, zonas y estands.
    const ana = temp.sqlite.prepare('SELECT id, name, email FROM users WHERE id = ?').get(ANA);
    assert.deepEqual({ ...ana }, { id: ANA, name: 'Ana Gómez', email: 'ana@event.com' });
    const stamp1 = temp.sqlite
      .prepare("SELECT user_id, stand_id, sync_status FROM stamps WHERE id = 'e1000000-0000-4000-8000-000000000001'")
      .get();
    assert.deepEqual({ ...stamp1 }, { user_id: ANA, stand_id: TECH_SOLUTIONS, sync_status: 'synced' });
    assert.equal(
      temp.sqlite.prepare('SELECT owner_id FROM stands WHERE id = ?').get(AI_LAB).owner_id,
      CARLOS,
    );
    assert.equal(
      temp.sqlite.prepare("SELECT zone_id FROM nfc_tags WHERE uid = 'tag-zone-auditorium'").get().zone_id,
      PABELLON,
    );
    assert.equal(
      temp.sqlite.prepare("SELECT zone_id FROM access_logs WHERE id = 'e4000000-0000-4000-8000-000000000001'").get()
        .zone_id,
      PABELLON,
    );

    // Las copias de gamificación siguen enlazadas con su sello y valoración originales.
    assert.equal(
      count(temp.sqlite, "SELECT COUNT(*) AS n FROM user_stamps WHERE id = 'e1000000-0000-4000-8000-000000000001' AND user_id = ? AND stand_id = ?", ANA, TECH_SOLUTIONS),
      1,
    );
    assert.equal(
      count(temp.sqlite, "SELECT COUNT(*) AS n FROM stand_ratings WHERE id = 'e2000000-0000-4000-8000-000000000001' AND user_id = ?", ANA),
      1,
    );
  } finally {
    temp.cleanup();
  }
});

test('[US-06.1] si el seed de la demo ya existía, las filas antiguas se fusionan con él', async () => {
  const temp = await createLegacySeedDatabase();
  try {
    // Un móvil en desarrollo ya tenía cargado el seed de la demo (Spec 06) junto al antiguo:
    // dos Ana, dos Carlos, dos Tech Solutions…
    const insert = (table, rows) => {
      for (const row of rows) {
        const columns = Object.keys(row);
        temp.sqlite
          .prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
          .run(...Object.values(row));
      }
    };
    insert('users', DEMO_USERS);
    insert('zones', DEMO_ZONES.map(({ id, name, max_capacity, required_role }) => ({ id, name, max_capacity, required_role })));
    insert('stands', DEMO_STANDS);
    insert('nfc_tags', DEMO_NFC_TAGS.map(({ id, uid, type, user_id, stand_id, zone_id }) => ({ id, uid, type, user_id, stand_id, zone_id })));
    temp.sqlite.exec(`
      INSERT INTO stamps (id, user_id, stand_id)
        VALUES ('e1000000-0000-4000-8000-0000000000ff', '${ANA}', '${TECH_SOLUTIONS}');
    `);

    await runInitialize(temp.database, true);

    assertAllIdsAreUuid(temp.sqlite);
    assert.deepEqual(temp.sqlite.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(count(temp.sqlite, "SELECT COUNT(*) AS n FROM users WHERE name = 'Ana Gómez'"), 1);
    assert.equal(
      temp.sqlite.prepare('SELECT email FROM users WHERE id = ?').get(ANA).email,
      'ana.gomez@yourway.demo',
    );
    // Ana ya tenía sello en Tech Solutions: el duplicado antiguo se descarta (UNIQUE).
    assert.equal(
      count(temp.sqlite, 'SELECT COUNT(*) AS n FROM stamps WHERE user_id = ? AND stand_id = ?', ANA, TECH_SOLUTIONS),
      1,
    );
    // Su pulsera antigua sigue siendo suya.
    assert.equal(
      temp.sqlite.prepare("SELECT user_id FROM nfc_tags WHERE uid = 'tag-user-ana'").get().user_id,
      ANA,
    );
    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM stands WHERE id = ?', TECH_SOLUTIONS), 1);
    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM leads WHERE scanner_user_id = ?', CARLOS), 2);
  } finally {
    temp.cleanup();
  }
});

test('[US-06.1] ejecutar la inicialización dos veces no cambia nada', async () => {
  const temp = await createLegacySeedDatabase();
  try {
    await runInitialize(temp.database, true);
    const snapshot = (table) =>
      temp.sqlite.prepare(`SELECT * FROM ${table} ORDER BY id`).all().map((row) => ({ ...row }));
    const before = TABLES_WITH_ID.map(snapshot);

    await runInitialize(temp.database, true);

    assert.deepEqual(TABLES_WITH_ID.map(snapshot), before);
  } finally {
    temp.cleanup();
  }
});

test('[US-06.1] el seed de la demo deja una zona en verde, otra en naranja y otra en rojo', async () => {
  const temp = createTempDatabase('your-way-task15-');
  try {
    await runInitialize(temp.database, true);
    const logs = temp.sqlite
      .prepare('SELECT id, user_id, zone_id, action, timestamp, sync_status FROM access_logs')
      .all()
      .map((row) => ({ ...row }));
    const demoLogs = logs.filter((log) => DEMO_ACCESS_LOGS.some((demo) => demo.id === log.id));

    assert.equal(demoLogs.length, DEMO_ACCESS_LOGS.length);
    assert.ok(demoLogs.every((log) => log.sync_status === 'synced'), 'ya están en Supabase');
    assert.deepEqual(
      DEMO_ZONES.map((zone) => calculateZoneOccupancy({ ...zone, current_capacity: 0 }, logs).level),
      ['available', 'medium', 'full'],
    );
  } finally {
    temp.cleanup();
  }
});

test('[US-06.1] el seed tiene etiqueta NFC para cada pulsera, estand y sala no VIP (Spec 17)', () => {
  const tagged = (type, key) =>
    new Set(DEMO_NFC_TAGS.filter((tag) => tag.type === type).map((tag) => tag[key]));
  assert.ok(DEMO_USERS.every((user) => tagged('USER_WRISTBAND', 'user_id').has(user.id)));
  assert.ok(DEMO_STANDS.every((stand) => tagged('STAND_POINT', 'stand_id').has(stand.id)));
  for (const zone of DEMO_ZONES) {
    assert.equal(tagged('ZONE_CHECKPOINT', 'zone_id').has(zone.id), zone.required_role !== 'VIP', zone.name);
  }
});
