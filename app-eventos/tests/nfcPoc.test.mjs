import assert from 'node:assert/strict';
import test from 'node:test';
import { NfcTagRepository } from '../src/database/NfcTagRepository.ts';
import { DEMO_EVENTO, DEMO_NFC_TAGS } from '../src/database/demoSeedData.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { NfcReadError } from '../src/domain/nfc/nfcReader.ts';
import { resolveTagUid } from '../src/domain/nfc/nfcTag.ts';
import { scanTag } from '../src/domain/nfc/scanTag.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

const NTAG_UID = '04A1B2C3D4E580';

function fakeReader(result) {
  return {
    kind: 'REAL',
    getAvailability: async () => 'READY',
    readTag: async () => {
      if (result instanceof Error) throw result;
      return result;
    },
    cancel: async () => {},
    openSettings: async () => {},
  };
}

const read = (uid, source = 'HARDWARE') => ({ uid, source, techTypes: ['NfcA'], ndefTexts: [] });

function fakeRepository(rows = {}) {
  const recorded = [];
  return {
    recorded,
    findByUid: async (uid) => rows[uid] ?? null,
    recordScan: async (record) => { recorded.push(record); },
  };
}

let idCounter = 0;
const deps = (reader, repository) => ({
  reader,
  repository,
  now: () => new Date('2026-11-24T10:00:00.000Z'),
  newId: () => `scan-${++idCounter}`,
});

async function createSeededDatabase() {
  const temp = createTempDatabase('your-way-nfc-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = true;
  try {
    await initializeAppDatabase(temp.database);
  } finally {
    globalThis.__DEV__ = wasDev;
  }
  return temp;
}

test('scanTag resuelve una etiqueta conocida y registra la lectura', async () => {
  const repository = fakeRepository({
    [NTAG_UID]: { uid: NTAG_UID, type: 'USER_WRISTBAND', user_id: 'u1', stand_id: null, zone_id: null },
  });
  const outcome = await scanTag(deps(fakeReader(read(NTAG_UID)), repository));
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.tag, { type: 'USER_WRISTBAND', uid: NTAG_UID, userId: 'u1' });
  assert.equal(repository.recorded.length, 1);
  assert.equal(repository.recorded[0].resolution, 'USER_WRISTBAND');
});

test('scanTag registra una etiqueta desconocida como UNKNOWN_TAG', async () => {
  const repository = fakeRepository();
  const outcome = await scanTag(deps(fakeReader(read(NTAG_UID, 'SIMULATED')), repository));
  assert.deepEqual([outcome.ok, outcome.reason, outcome.uid], [false, 'UNKNOWN_TAG', NTAG_UID]);
  assert.equal(repository.recorded[0].uidSource, 'SIMULATED');
});

test('scanTag no escribe nada si la lectura falla o se cancela', async () => {
  for (const reason of ['CANCELLED', 'TIMEOUT', 'UNREADABLE', 'FAILED']) {
    const repository = fakeRepository();
    const outcome = await scanTag(deps(fakeReader(new NfcReadError(reason, reason)), repository));
    assert.deepEqual(outcome, { ok: false, reason });
    assert.equal(repository.recorded.length, 0);
  }
});

test('con SQLite real: todas las etiquetas del seed se resuelven a su usuario, estand o zona', async () => {
  const temp = await createSeededDatabase();
  try {
    const repository = new NfcTagRepository(temp.database);
    for (const seeded of DEMO_NFC_TAGS) {
      const resolution = await resolveTagUid(seeded.uid, repository);
      assert.equal(resolution.ok, true, seeded.uid);
      assert.equal(resolution.tag.type, seeded.type);
      const expectedId = seeded.user_id ?? seeded.stand_id ?? seeded.zone_id;
      const id = resolution.tag.userId ?? resolution.tag.standId ?? resolution.tag.zoneId;
      assert.equal(id, expectedId, seeded.uid);
    }
    assert.deepEqual(await resolveTagUid('04:FF:FF:FF:FF:FF', repository), {
      ok: false,
      error: 'UNKNOWN_TAG',
      uid: '04FFFFFFFFFF',
    });
  } finally {
    temp.cleanup();
  }
});

test('con SQLite real: el simulador lista pulseras, estands y puertas con su nombre', async () => {
  const temp = await createSeededDatabase();
  try {
    const options = await new NfcTagRepository(temp.database).listTagOptions(DEMO_EVENTO.id);
    assert.equal(options.length, DEMO_NFC_TAGS.length);
    assert.deepEqual(
      [...new Set(options.map((option) => option.type))],
      ['USER_WRISTBAND', 'STAND_POINT', 'ZONE_CHECKPOINT'],
    );
    assert.ok(options.some((option) => option.label === 'Ana Gómez'));
    assert.ok(options.some((option) => option.label === 'Tech Solutions'));
    assert.ok(options.some((option) => option.label === 'Pabellón General'));
  } finally {
    temp.cleanup();
  }
});

test('con SQLite real: el simulador solo lista las etiquetas activas del evento', async () => {
  const temp = await createSeededDatabase();
  try {
    const otroEvento = 'f1600000-0000-4000-8000-000000000001';
    temp.sqlite.exec(`
      INSERT INTO eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, updated_at, sync_status)
        VALUES ('${otroEvento}', 'Otro evento', '2026-12-07T09:00:00Z', '2026-12-07T20:00:00Z', 'Sala',
                '2026-12-07T09:00:00Z', 'synced');
      INSERT INTO nfc_tags (id, uid, type, user_id, stand_id, evento_id) VALUES
        ('f1600000-0000-4000-8000-000000000401', '04:CC:00:00:00:00:01', 'USER_WRISTBAND',
         '${DEMO_NFC_TAGS[0].user_id}', NULL, '${otroEvento}');
      UPDATE nfc_tags SET deleted_at = '2026-12-07T10:00:00Z' WHERE id = '${DEMO_NFC_TAGS[0].id}';
    `);
    const repository = new NfcTagRepository(temp.database);

    const delEvento = await repository.listTagOptions(DEMO_EVENTO.id);
    assert.equal(delEvento.length, DEMO_NFC_TAGS.length - 1);
    assert.ok(delEvento.every((option) => option.evento_id === DEMO_EVENTO.id));
    assert.ok(!delEvento.some((option) => option.uid === DEMO_NFC_TAGS[0].uid));

    const delOtro = await repository.listTagOptions(otroEvento);
    assert.deepEqual(delOtro.map((option) => option.uid), ['04:CC:00:00:00:00:01']);

    assert.deepEqual(await repository.listTagOptions(null), []);
  } finally {
    temp.cleanup();
  }
});

test('con SQLite real: una etiqueta nueva es UNKNOWN_TAG, se vincula y se resuelve como pulsera', async () => {
  const temp = await createSeededDatabase();
  try {
    const repository = new NfcTagRepository(temp.database);
    const reader = fakeReader(read(NTAG_UID));

    const first = await scanTag(deps(reader, repository));
    assert.equal(first.reason, 'UNKNOWN_TAG');

    const candidates = await repository.listUsersWithoutWristband();
    assert.ok(candidates.length > 0);
    await repository.linkTestWristband(NTAG_UID, candidates[0].id);

    const second = await scanTag(deps(reader, repository));
    assert.deepEqual(second.tag, { type: 'USER_WRISTBAND', uid: NTAG_UID, userId: candidates[0].id });

    const history = await repository.listRecentScans();
    assert.equal(history.length, 2);
    assert.deepEqual(history[0].techTypes, ['NfcA']);
  } finally {
    temp.cleanup();
  }
});
