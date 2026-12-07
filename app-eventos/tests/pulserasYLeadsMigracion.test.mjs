import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { NfcTagRepository } from '../src/database/NfcTagRepository.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 15: migración local 24 (pulseras personales y contactos B2B), equivalente a la 0018 remota.

const EVENTO = 'e1500000-0000-4000-8000-000000000001';
const OTRO_EVENTO = 'e1500000-0000-4000-8000-000000000002';
const ANA = 'e1500000-0000-4000-8000-000000000101';
const LUIS = 'e1500000-0000-4000-8000-000000000102';
const SIN_EVENTO = 'e1500000-0000-4000-8000-000000000103';
const STAND = 'e1500000-0000-4000-8000-000000000201';
const ZONA = 'e1500000-0000-4000-8000-000000000301';

const VERSION_ANTERIOR = 22;

function userVersion(sqlite) {
  return sqlite.prepare('PRAGMA user_version').get().user_version;
}

/** Base en la versión 22 (anterior a la Spec 15) con etiquetas y leads como los dejaba la app antes de la Spec 15. */
async function conBaseAnterior(prueba) {
  const temp = createTempDatabase('your-way-pulseras-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database, VERSION_ANTERIOR);
    assert.equal(userVersion(temp.sqlite), VERSION_ANTERIOR);
    temp.sqlite.exec(`
      INSERT INTO eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, updated_at, sync_status)
        VALUES ('${EVENTO}', 'Evento', '2026-12-01T10:00:00Z', '2026-12-01T12:00:00Z', 'Sala',
                '2026-12-01T10:00:00Z', 'synced');
      INSERT INTO users (id, name, email, role, evento_id) VALUES
        ('${ANA}', 'Ana', 'ana@t.com', 'ATTENDEE', '${EVENTO}'),
        ('${LUIS}', 'Luis', 'luis@t.com', 'ATTENDEE', '${EVENTO}'),
        ('${SIN_EVENTO}', 'Nadie', 'nadie@t.com', 'ATTENDEE', NULL);
      INSERT INTO zones (id, name, max_capacity, evento_id) VALUES ('${ZONA}', 'Sala', 10, '${EVENTO}');
      INSERT INTO stands (id, name, map_x, map_y, evento_id) VALUES ('${STAND}', 'Estand', 1, 1, '${EVENTO}');
      INSERT INTO nfc_tags (id, uid, type, user_id, stand_id, zone_id) VALUES
        ('e1500000-0000-4000-8000-000000000401', '04:AA:00:00:00:01', 'USER_WRISTBAND', '${ANA}', NULL, NULL),
        ('e1500000-0000-4000-8000-000000000402', '04AA00000001', 'USER_WRISTBAND', '${LUIS}', NULL, NULL),
        ('e1500000-0000-4000-8000-000000000403', '04:BB:00:00:00:01', 'STAND_POINT', NULL, '${STAND}', NULL),
        ('e1500000-0000-4000-8000-000000000404', '04:CC:00:00:00:01', 'ZONE_CHECKPOINT', NULL, NULL, '${ZONA}');
      INSERT INTO leads (id, scanner_user_id, scanned_user_id, scanned_at) VALUES
        ('e1500000-0000-4000-8000-000000000501', '${ANA}', '${LUIS}', '2026-12-01T10:00:00Z'),
        ('e1500000-0000-4000-8000-000000000502', '${ANA}', '${LUIS}', '2026-12-01T11:00:00Z'),
        ('e1500000-0000-4000-8000-000000000503', '${SIN_EVENTO}', '${LUIS}', '2026-12-01T12:00:00Z');
    `);
    await prueba(temp);
  } finally {
    temp.cleanup();
  }
}

/** Base ya migrada, vacía, para probar las restricciones. */
async function conBaseActual(prueba) {
  const temp = createTempDatabase('your-way-pulseras-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database);
    await prueba(temp);
  } finally {
    temp.cleanup();
  }
}

const pulsera = (sqlite, id, uid, userId, eventoId, deletedAt = null) =>
  sqlite
    .prepare(
      `INSERT INTO nfc_tags (id, uid, type, user_id, evento_id, deleted_at)
       VALUES (?, ?, 'USER_WRISTBAND', ?, ?, ?)`,
    )
    .run(id, uid, userId, eventoId, deletedAt);

const lead = (sqlite, id, eventoId, scanner, scanned, deletedAt = null) =>
  sqlite
    .prepare(
      `INSERT INTO leads (id, evento_id, scanner_user_id, scanned_user_id, tag_uid, scanned_at, deleted_at)
       VALUES (?, ?, ?, ?, '04AA00000001', '2026-12-06T10:00:00Z', ?)`,
    )
    .run(id, eventoId, scanner, scanned, deletedAt);

test('[Spec 15] la migración 24 da a cada etiqueta el evento de su estand, su sala o su dueño', async () => {
  await conBaseAnterior(async ({ sqlite, database }) => {
    await runMigrations(database);
    assert.ok(userVersion(sqlite) > VERSION_ANTERIOR);

    const eventos = Object.fromEntries(
      sqlite.prepare('SELECT uid, evento_id FROM nfc_tags').all().map((row) => [row.uid, row.evento_id]),
    );
    assert.deepEqual(eventos, {
      '04:AA:00:00:00:01': EVENTO,
      '04AA00000001': EVENTO,
      '04:BB:00:00:00:01': EVENTO,
      '04:CC:00:00:00:01': EVENTO,
    });
  });
});

test('[Spec 15] si dos etiquetas activas tenían el mismo UID en el evento, se conserva la primera', async () => {
  await conBaseAnterior(async ({ sqlite, database }) => {
    await runMigrations(database);

    const filas = sqlite
      .prepare("SELECT user_id, deleted_at FROM nfc_tags WHERE type = 'USER_WRISTBAND' ORDER BY rowid")
      .all();
    assert.equal(filas.length, 2, 'no se pierde ninguna fila');
    assert.equal(filas[0].user_id, ANA);
    assert.equal(filas[0].deleted_at, null);
    assert.equal(filas[1].user_id, LUIS);
    assert.notEqual(filas[1].deleted_at, null);

    // findByUid solo devuelve la etiqueta activa, con cualquier formato del UID.
    const tag = await new NfcTagRepository(database).findByUid('04AA00000001');
    assert.equal(tag?.user_id, ANA);
  });
});

test('[Spec 15] los leads antiguos conservan sus filas, con el evento de quien escaneó', async () => {
  await conBaseAnterior(async ({ sqlite, database }) => {
    // Hasta la migración 24 (la siguiente que toca `leads` retira los que no tienen pulsera).
    await runMigrations(database, VERSION_ANTERIOR + 1);

    const filas = sqlite.prepare('SELECT id, evento_id, tag_uid, deleted_at FROM leads ORDER BY id').all();
    assert.equal(filas.length, 3);
    assert.equal(filas[0].evento_id, EVENTO);
    assert.equal(filas[0].deleted_at, null);
    // El mismo contacto repetido en el evento: el segundo queda con borrado lógico.
    assert.equal(filas[1].evento_id, EVENTO);
    assert.notEqual(filas[1].deleted_at, null);
    // Sin evento: se conserva; el servidor lo rechazará si llega a subirse.
    assert.equal(filas[2].evento_id, null);
    assert.ok(filas.every((fila) => fila.tag_uid === null));

    const columnas = sqlite.prepare('PRAGMA table_info(leads)').all().map((columna) => columna.name);
    for (const columna of [
      'evento_id',
      'tag_uid',
      'contacto_nombre',
      'contacto_empresa',
      'contacto_linkedin_url',
      'contacto_actualizado_at',
      'sync_status',
    ]) {
      assert.ok(columnas.includes(columna), `falta leads.${columna}`);
    }
  });
});

test('[Spec 15] un UID tiene una sola etiqueta activa por evento, en cualquier formato', async () => {
  await conBaseActual(async ({ sqlite }) => {
    pulsera(sqlite, 'e1500000-0000-4000-8000-000000000601', '04:AA:00:00:00:01', ANA, EVENTO);

    assert.throws(
      () => pulsera(sqlite, 'e1500000-0000-4000-8000-000000000602', '04-aa-00-00-00-01', LUIS, EVENTO),
      /UNIQUE/,
    );
    // En otro evento la misma pulsera física puede vincularse.
    pulsera(sqlite, 'e1500000-0000-4000-8000-000000000603', '04AA00000001', LUIS, OTRO_EVENTO);

    // Liberada, puede vincularla otra persona del mismo evento.
    sqlite
      .prepare("UPDATE nfc_tags SET deleted_at = '2026-12-06T10:00:00Z' WHERE id = ?")
      .run('e1500000-0000-4000-8000-000000000601');
    pulsera(sqlite, 'e1500000-0000-4000-8000-000000000604', '04 AA 00 00 00 01', LUIS, EVENTO);
  });
});

test('[Spec 15] el mismo contacto solo se guarda una vez por evento', async () => {
  await conBaseActual(async ({ sqlite }) => {
    lead(sqlite, 'e1500000-0000-4000-8000-000000000701', EVENTO, ANA, LUIS);

    assert.throws(() => lead(sqlite, 'e1500000-0000-4000-8000-000000000702', EVENTO, ANA, LUIS), /UNIQUE/);
    // En otro evento, o en sentido contrario, es otro contacto.
    lead(sqlite, 'e1500000-0000-4000-8000-000000000703', OTRO_EVENTO, ANA, LUIS);
    lead(sqlite, 'e1500000-0000-4000-8000-000000000704', EVENTO, LUIS, ANA);
    // Un lead con borrado lógico no cuenta.
    lead(sqlite, 'e1500000-0000-4000-8000-000000000705', EVENTO, ANA, LUIS, '2026-12-06T11:00:00Z');

    const nuevo = sqlite
      .prepare('SELECT sync_status, contacto_nombre FROM leads WHERE id = ?')
      .get('e1500000-0000-4000-8000-000000000701');
    assert.deepEqual({ ...nuevo }, { sync_status: 'pending', contacto_nombre: null });
  });
});

test('los leads activos sin pulsera (seed antiguo, anteriores a la Spec 15) se retiran', async () => {
  await conBaseAnterior(async ({ sqlite, database }) => {
    await runMigrations(database, VERSION_ANTERIOR + 1);
    // Uno capturado ya con la Spec 15 (con UID), pendiente de subir.
    lead(sqlite, 'e1500000-0000-4000-8000-000000000504', EVENTO, LUIS, ANA);
    await runMigrations(database);

    const activos = sqlite
      .prepare('SELECT id, sync_status FROM leads WHERE deleted_at IS NULL ORDER BY id')
      .all()
      .map((fila) => ({ ...fila }));
    assert.deepEqual(activos, [{ id: 'e1500000-0000-4000-8000-000000000504', sync_status: 'pending' }]);
    // Retirados ahora (la 502 ya la retiró la nº 24, por repetida): no se intentan subir.
    const retirados = sqlite
      .prepare(
        `SELECT sync_status FROM leads
         WHERE id IN ('e1500000-0000-4000-8000-000000000501', 'e1500000-0000-4000-8000-000000000503')`,
      )
      .all();
    assert.deepEqual(retirados.map((fila) => fila.sync_status), ['synced', 'synced']);
  });
});
