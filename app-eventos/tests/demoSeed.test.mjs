import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  DEMO_EVENTO,
  DEMO_LOGROS,
  DEMO_NFC_TAGS,
  DEMO_RETOS,
  DEMO_TRAMOS,
  DEMO_STANDS,
  DEMO_USERS,
  DEMO_ZONES,
} from '../src/database/demoSeedData.ts';
import {
  initializeAppDatabase,
  initializeDatabase,
  runMigrations,
  seedDevData,
} from '../src/database/initializeDatabase.ts';
import { validarReto } from '../src/domain/retos/reto.ts';
import { validarLogro } from '../src/domain/gamification/logrosEvento.ts';
import { validarTramos } from '../src/domain/gamification/premios.ts';
import { calcularCentroideArea, validarAreaSala, validarSolapeAreaSala } from '../src/domain/map/areaSala.ts';
import { asignarSalaDeStand } from '../src/domain/map/standZoneAssignment.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Ruta desde app-eventos/, donde se ejecutan tanto `npm run test:domain` como Jest.
const SEED_SQL = readFileSync(join(process.cwd(), '..', 'supabase', 'seed.sql'), 'utf8');
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const EVENTO_ID = '00000000-0000-4000-8000-000000000001';
const USER_1 = '850e8400-e29b-41d4-a716-000000000001';
const USER_2 = '850e8400-e29b-41d4-a716-000000000002';
const STAND = '750e8400-e29b-41d4-a716-000000000001';
const ZONE = '950e8400-e29b-41d4-a716-000000000001';

async function runInitialize(database, dev) {
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = dev;
  try {
    await initializeAppDatabase(database);
  } finally {
    globalThis.__DEV__ = wasDev;
  }
}

function userVersion(sqlite) {
  return sqlite.prepare('PRAGMA user_version').get().user_version;
}

function tableCounts(sqlite) {
  const tables = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((row) => row.name)
    .sort();
  return Object.fromEntries(
    tables.map((name) => [name, sqlite.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get().n]),
  );
}

/** Convierte una tupla SQL `('a', NULL, 3)` en `['a', null, 3]`. */
function parseTuple(line) {
  const values = [];
  const body = line.trim().replace(/^\(/, '').replace(/\),?$/, '');
  const token = /\s*(?:'((?:[^']|'')*)'|(NULL)|(-?\d+(?:\.\d+)?))\s*(?:,|$)/gy;
  let match;
  while (token.lastIndex < body.length && (match = token.exec(body)) !== null) {
    if (match[1] !== undefined) values.push(match[1].replace(/''/g, "'"));
    else if (match[2] !== undefined) values.push(null);
    else values.push(Number(match[3]));
  }
  return values;
}

/** Miembros del evento demo en seed.sql: `[evento_id, user_id, rol]` (Spec 09b). */
function seedMiembros() {
  const bloque =
    /INSERT INTO evento_miembros \(evento_id, user_id, rol\) VALUES\n([\s\S]*?)\nON CONFLICT \(evento_id, user_id\) DO NOTHING;/.exec(
      SEED_SQL,
    );
  assert.ok(bloque, 'falta el INSERT de evento_miembros en seed.sql');
  return bloque[1].split('\n').map(parseTuple);
}

/** Filas de `INSERT INTO <table> (...) VALUES ... ON CONFLICT` en seed.sql, como objetos. */
function seedRows(table) {
  const block = new RegExp(
    `INSERT INTO ${table} \\(([^)]*)\\) VALUES\\n([\\s\\S]*?)\\nON CONFLICT \\(id\\) (?:DO NOTHING|DO UPDATE SET [\\s\\S]*?);`,
  ).exec(SEED_SQL);
  assert.ok(block, `seed.sql no tiene el INSERT de ${table}`);
  const columns = block[1].split(',').map((column) => column.trim());
  return block[2].split('\n').map((line) => {
    const values = parseTuple(line);
    assert.equal(values.length, columns.length, `fila mal formada en ${table}: ${line}`);
    return Object.fromEntries(columns.map((column, index) => [column, values[index]]));
  });
}

/** `node:sqlite` devuelve objetos sin prototipo: se copian a objetos normales para compararlos. */
const plain = (rows) => rows.map((row) => ({ ...row }));
const byId = (rows) => plain(rows).sort((a, b) => a.id.localeCompare(b.id));

/** BD en versión 4 (antes de esta spec) con datos en las tablas principales. */
async function createVersion4Database() {
  const temp = createTempDatabase('your-way-demo-seed-');
  await initializeDatabase(temp.database);
  await runMigrations(temp.database, 4);
  temp.sqlite.exec(`
    INSERT INTO users (id, name, email, role) VALUES
      ('${USER_1}', 'Ana', 'ana@test.com', 'ATTENDEE'),
      ('${USER_2}', 'Luis', 'luis@test.com', 'VIP');
    INSERT INTO zones (id, name, max_capacity, required_role) VALUES
      ('${ZONE}', 'Sala', 100, 'ATTENDEE');
    INSERT INTO stands (id, name, owner_id, map_x, map_y, evento_id, zone_id) VALUES
      ('${STAND}', 'Estand', '${USER_1}', 10, 10, '${EVENTO_ID}', '${ZONE}');
    INSERT INTO nfc_tags (uid, type, user_id, stand_id, zone_id) VALUES
      ('tag-ana', 'USER_WRISTBAND', '${USER_1}', NULL, NULL),
      ('tag-estand', 'STAND_POINT', NULL, '${STAND}', NULL),
      ('tag-sala', 'ZONE_CHECKPOINT', NULL, NULL, '${ZONE}');
    INSERT INTO stamps (id, user_id, stand_id) VALUES ('stamp-a', '${USER_1}', '${STAND}');
    INSERT INTO ratings (id, user_id, stand_id, score) VALUES ('rating-a', '${USER_1}', '${STAND}', 4);
    INSERT INTO leads (id, scanner_user_id, scanned_user_id) VALUES ('lead-a', '${USER_1}', '${USER_2}');
    INSERT INTO access_logs (id, user_id, zone_id, action) VALUES ('log-a', '${USER_1}', '${ZONE}', 'ENTRY');
  `);
  assert.equal(userVersion(temp.sqlite), 4);
  return temp;
}

test('[US-06.1] una base en versión 4 migra a la versión actual sin perder filas', async () => {
  const temp = await createVersion4Database();
  try {
    const before = tableCounts(temp.sqlite);
    const tagsBefore = plain(
      temp.sqlite.prepare('SELECT uid, type, user_id, stand_id, zone_id FROM nfc_tags ORDER BY uid').all(),
    );

    await runInitialize(temp.database, false);

    assert.ok(userVersion(temp.sqlite) >= 6);
    const expectedCounts = {
      ...before,
      evento_miembros_resumen_local: 0,
      event_ratings: 0,
      stand_retos: 0,
      reto_intentos: 0,
      event_achievements: 0,
      prize_tiers: 0,
    };
    delete expectedCounts.zone_occupancy_cache;
    delete expectedCounts.flash_mission_alerts;
    assert.deepEqual(tableCounts(temp.sqlite), expectedCounts);

    const tagsAfter = temp.sqlite
      .prepare('SELECT id, uid, type, user_id, stand_id, zone_id FROM nfc_tags ORDER BY uid')
      .all();
    assert.deepEqual(
      tagsAfter.map(({ id, ...rest }) => rest),
      tagsBefore,
    );
    for (const tag of tagsAfter) {
      assert.match(tag.id, UUID_V4);
    }
    assert.equal(new Set(tagsAfter.map((tag) => tag.id)).size, tagsAfter.length);
  } finally {
    temp.cleanup();
  }
});

test('[US-06.1] nfc_tags usa id como clave primaria y uid único en cada evento (Spec 15)', async () => {
  const temp = await createVersion4Database();
  try {
    await runInitialize(temp.database, false);

    const columns = temp.sqlite.prepare('PRAGMA table_info(nfc_tags)').all();
    assert.deepEqual(
      columns.filter((column) => column.pk > 0).map((column) => column.name),
      ['id'],
    );
    // La pulsera de Ana recibe el evento de Ana (el de su estand) en la migración 24.
    assert.equal(
      temp.sqlite.prepare("SELECT evento_id FROM nfc_tags WHERE uid = 'tag-ana'").get().evento_id,
      EVENTO_ID,
    );
    assert.throws(() =>
      temp.sqlite.exec(`
        INSERT INTO nfc_tags (id, uid, type, user_id, evento_id)
        VALUES ('d4000000-0000-4000-8000-00000000ffff', 'TAG-ANA', 'USER_WRISTBAND', '${USER_2}', '${EVENTO_ID}');
      `),
    );
  } finally {
    temp.cleanup();
  }
});

test('[US-06.1] nfc_tags genera un UUID v4 si el alta solo indica el uid (migración 6)', async () => {
  const temp = await createVersion4Database();
  try {
    await runInitialize(temp.database, false);

    temp.sqlite.exec(`
      INSERT INTO nfc_tags (uid, type, user_id) VALUES ('04A1B2C3D4E580', 'USER_WRISTBAND', '${USER_2}');
    `);
    const { id } = temp.sqlite.prepare("SELECT id FROM nfc_tags WHERE uid = '04A1B2C3D4E580'").get();
    assert.match(id, UUID_V4);
  } finally {
    temp.cleanup();
  }
});

test('[US-06.1] el seed local carga exactamente los mismos datos que supabase/seed.sql', async () => {
  const temp = createTempDatabase('your-way-demo-seed-');
  try {
    await runInitialize(temp.database, true);
    const local = (sql) => byId(temp.sqlite.prepare(sql).all());

    // Spec 09b: en local solo están los miembros del evento demo, y `users.role` local guarda
    // su rol en el evento (`evento_miembros.rol` de seed.sql), no el rol global.
    const rolEnEvento = new Map(seedMiembros().map(([, userId, rol]) => [userId, rol]));
    assert.deepEqual(
      local("SELECT id, name, email, role, company FROM users WHERE id LIKE 'd1%'"),
      byId(
        seedRows('users')
          .filter((user) => rolEnEvento.has(user.id))
          .map((user) => ({ ...user, role: rolEnEvento.get(user.id) })),
      ),
    );
    assert.deepEqual(
      local(
        "SELECT id, name, max_capacity, current_capacity, required_role, evento_id, map_x, map_y, area_json FROM zones WHERE id LIKE 'd2%'",
      ),
      byId(seedRows('zones')),
    );
    // Spec 12: logros y tramos de premio de la demo.
    assert.deepEqual(
      local(
        `SELECT id, evento_id, stand_id, zone_id, nombre, descripcion FROM event_achievements
         WHERE id LIKE 'd8%' AND sync_status = 'SYNCED' AND deleted_at IS NULL`,
      ),
      byId(seedRows('event_achievements')),
    );
    assert.deepEqual(
      local(
        `SELECT id, evento_id, porcentaje_minimo, premio FROM prize_tiers
         WHERE id LIKE 'd9%' AND sync_status = 'SYNCED' AND deleted_at IS NULL`,
      ),
      byId(seedRows('prize_tiers')),
    );
    assert.deepEqual(
      local(
        "SELECT id, name, owner_id, map_x, map_y, evento_id, zone_id FROM stands WHERE id LIKE 'd3%'",
      ),
      byId(seedRows('stands')),
    );
    // Spec 13: los retos de la demo, iguales en local y en seed.sql.
    assert.deepEqual(
      local(
        `SELECT id, evento_id, stand_id, tipo, preguntas_json, aciertos_minimos, segundos_por_pregunta,
                minijuego_id, puntuacion_minima, limite_segundos
         FROM stand_retos WHERE id LIKE 'd7%' AND sync_status = 'SYNCED' AND deleted_at IS NULL`,
      ),
      byId(seedRows('stand_retos')),
    );

    assert.deepEqual(
      local('SELECT id, uid, type, user_id, stand_id, zone_id, evento_id FROM nfc_tags'),
      byId(seedRows('nfc_tags')),
    );

    assert.deepEqual(
      local(
        "SELECT id, user_id, zone_id, action, timestamp FROM access_logs WHERE id LIKE 'd6%'",
      ),
      byId(seedRows('access_logs')),
    );

    const [seedEvento] = seedRows('eventos');
    assert.equal(seedEvento.id, DEMO_EVENTO.id);
    assert.equal(seedEvento.aforo_global, DEMO_EVENTO.aforo_global);
    const eventoLocal = temp.sqlite
      .prepare('SELECT id, aforo_global FROM eventos WHERE id = ?')
      .get(seedEvento.id);
    assert.deepEqual(
      { ...eventoLocal },
      { id: seedEvento.id, aforo_global: seedEvento.aforo_global },
    );
  } finally {
    temp.cleanup();
  }
});

test('[US-06.1] el seed tiene la composición de la demo y UUID v4 válidos', () => {
  const roles = DEMO_USERS.reduce((count, user) => {
    count[user.role] = (count[user.role] ?? 0) + 1;
    return count;
  }, {});
  assert.deepEqual(roles, { ATTENDEE: 5, VIP: 2, STAFF: 1, EXHIBITOR: 1 });
  assert.deepEqual(
    DEMO_ZONES.map((zone) => zone.required_role).sort(),
    ['ATTENDEE', 'STAFF', 'VIP'],
  );
  assert.ok(DEMO_ZONES.every((zone) => zone.max_capacity > 0));
  assert.equal(DEMO_STANDS.length, 4);
  assert.ok(
    DEMO_STANDS.every(
      (stand) => stand.map_x >= 0 && stand.map_x <= 100 && stand.map_y >= 0 && stand.map_y <= 100,
    ),
  );

  const tagsOfType = (type) => DEMO_NFC_TAGS.filter((tag) => tag.type === type);
  assert.deepEqual(
    tagsOfType('USER_WRISTBAND').map((tag) => tag.user_id),
    DEMO_USERS.map((user) => user.id),
  );
  assert.deepEqual(
    tagsOfType('STAND_POINT').map((tag) => tag.stand_id),
    DEMO_STANDS.map((stand) => stand.id),
  );
  // Spec 17: las salas VIP no tienen pegatina.
  assert.deepEqual(
    tagsOfType('ZONE_CHECKPOINT').map((tag) => tag.zone_id),
    DEMO_ZONES.filter((zone) => zone.required_role !== 'VIP').map((zone) => zone.id),
  );
  assert.equal(tagsOfType('USER_WRISTBAND')[8].uid, '04:A1:00:00:00:0A');
  assert.equal(tagsOfType('USER_WRISTBAND')[7].uid, '04:A1:00:00:00:09');
  assert.equal(tagsOfType('STAND_POINT')[0].uid, '04:B1:00:00:00:01');
  assert.equal(tagsOfType('ZONE_CHECKPOINT')[1].uid, '04:C1:00:00:00:03');

  // Spec 13: un cuestionario y un minijuego válidos, en estands distintos y sin reto en Tech Solutions
  // (los tests del escáner lo sellan directamente).
  assert.deepEqual(DEMO_RETOS.map((reto) => reto.tipo).sort(), ['CUESTIONARIO', 'MINIJUEGO']);
  for (const reto of DEMO_RETOS) validarReto(reto);
  assert.equal(new Set(DEMO_RETOS.map((reto) => reto.standId)).size, DEMO_RETOS.length);
  assert.ok(DEMO_RETOS.every((reto) => DEMO_STANDS.some((stand) => stand.id === reto.standId)));
  assert.ok(!DEMO_RETOS.some((reto) => reto.standId === DEMO_STANDS[0].id));

  // Spec 12: áreas válidas, sin solapes, con su centroide, y que contienen los estands de su sala.
  for (const zone of DEMO_ZONES) {
    assert.equal(validarAreaSala(zone.area), null, zone.name);
    assert.deepEqual(calcularCentroideArea(zone.area), { x: zone.map_x, y: zone.map_y });
  }
  const salas = DEMO_ZONES.map((zone) => ({ ...zone, evento_id: DEMO_EVENTO.id, deleted_at: null }));
  for (const zone of salas) {
    assert.equal(validarSolapeAreaSala(zone.area, salas, zone.id), null, zone.name);
  }
  for (const stand of DEMO_STANDS) {
    assert.equal(asignarSalaDeStand(stand, salas), stand.zone_id, stand.name);
  }
  // Spec 17: un logro por estand y por sala no VIP; la VIP sin logros ni pegatina (la Spec 17
  // retiró «Invitado VIP»); tramos 0, 50 y 100 %.
  for (const logro of DEMO_LOGROS) validarLogro(logro);
  const salaVip = DEMO_ZONES.find((zone) => zone.required_role === 'VIP').id;
  for (const stand of DEMO_STANDS) {
    const esperado = stand.zone_id === salaVip ? 0 : 1;
    assert.equal(DEMO_LOGROS.filter((logro) => logro.stand_id === stand.id).length, esperado, stand.name);
  }
  for (const zone of DEMO_ZONES) {
    const esperado = zone.required_role === 'VIP' ? 0 : 1;
    assert.equal(DEMO_LOGROS.filter((logro) => logro.zone_id === zone.id).length, esperado, zone.name);
    assert.equal(
      DEMO_NFC_TAGS.filter((tag) => tag.type === 'ZONE_CHECKPOINT' && tag.zone_id === zone.id).length,
      esperado,
      zone.name,
    );
  }
  assert.ok(!DEMO_LOGROS.some((logro) => logro.id === 'd8000000-0000-4000-8000-000000000002'));
  validarTramos(DEMO_TRAMOS.map((t) => ({ porcentaje: String(t.porcentaje_minimo), premio: t.premio })));
  assert.deepEqual(DEMO_TRAMOS.map((t) => t.porcentaje_minimo), [0, 50, 100]);

  const ids = [DEMO_USERS, DEMO_ZONES, DEMO_STANDS, DEMO_NFC_TAGS, DEMO_RETOS, DEMO_LOGROS, DEMO_TRAMOS]
    .flat()
    .map((row) => row.id);
  for (const id of ids) {
    assert.match(id, UUID_V4);
  }
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(DEMO_NFC_TAGS.map((tag) => tag.uid)).size, DEMO_NFC_TAGS.length);
});

test('[US-06.1] cargar el seed local dos veces no duplica filas', async () => {
  const temp = createTempDatabase('your-way-demo-seed-');
  try {
    await runInitialize(temp.database, true);
    const before = tableCounts(temp.sqlite);
    await seedDevData(temp.database);
    assert.deepEqual(tableCounts(temp.sqlite), before);
  } finally {
    temp.cleanup();
  }
});

test('[US-06.1] [US-08.1] seed.sql es idempotente: cada INSERT usa ON CONFLICT', () => {
  const inserts = SEED_SQL.match(/^INSERT INTO /gm) ?? [];
  const guarded = SEED_SQL.match(
    /^ON CONFLICT \([^)]+\) (?:DO NOTHING|DO UPDATE SET aforo_global = EXCLUDED\.aforo_global|DO UPDATE SET area_json = EXCLUDED\.area_json, map_x = EXCLUDED\.map_x, map_y = EXCLUDED\.map_y WHERE zones\.area_json IS NULL);$/gm,
  ) ?? [];
  assert.equal(inserts.length, 10);
  assert.equal(guarded.length, inserts.length);
});

test('[US-09b.1] el evento demo es de Elena (ADMIN) y tiene los códigos YWDEMO y YWSTAF', () => {
  assert.match(
    SEED_SQL,
    new RegExp(
      `^UPDATE eventos\\nSET codigo = 'YWDEMO',\\n    codigo_staff = 'YWSTAF',\\n` +
        `    organizador_id = 'd1000000-0000-4000-8000-000000000008'\\nWHERE id = '${DEMO_EVENTO.id}';$`,
      'm',
    ),
  );
  const elena = seedRows('users').find((user) => user.name === 'Elena Navarro');
  assert.equal(elena.role, 'ADMIN');
  assert.equal(DEMO_USERS.some((user) => user.id === elena.id), false);
});

test('[US-09b.1] los demás usuarios del seed son USER, salvo Irene (ADMIN sin evento)', () => {
  const roles = Object.fromEntries(seedRows('users').map((user) => [user.name, user.role]));
  assert.equal(roles['Irene Vargas'], 'ADMIN');
  const users = Object.entries(roles).filter(([nombre]) => !['Elena Navarro', 'Irene Vargas'].includes(nombre));
  assert.equal(users.length, 11);
  assert.ok(users.every(([, rol]) => rol === 'USER'));
});

test('[US-09b.2] los miembros del evento demo son los usuarios locales con su rol en el evento', () => {
  const miembros = seedMiembros();
  assert.ok(miembros.every(([eventoId]) => eventoId === DEMO_EVENTO.id));
  assert.deepEqual(
    miembros.map(([, userId, rol]) => [userId, rol]),
    DEMO_USERS.map((user) => [user.id, user.role]),
  );

  const sinEvento = seedRows('users')
    .filter((user) => !miembros.some(([, userId]) => userId === user.id))
    .map((user) => user.name);
  assert.deepEqual(sinEvento, ['Elena Navarro', 'Irene Vargas', 'Hugo Prieto', 'Nora Sánchez']);
});
