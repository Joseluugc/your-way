import assert from 'node:assert/strict';
import test from 'node:test';
import { NfcTagRepository } from '../src/database/NfcTagRepository.ts';
import { RatingRepository } from '../src/database/RatingRepository.ts';
import { RetoRepository } from '../src/database/RetoRepository.ts';
import { StampRepository } from '../src/database/StampRepository.ts';
import { DEMO_EVENTO, DEMO_NFC_TAGS, DEMO_STANDS, DEMO_USERS, DEMO_ZONES } from '../src/database/demoSeedData.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { createEventBus } from '../src/domain/events/eventBus.ts';
import { anunciarSelloConseguido, createStamp, decideStamp } from '../src/domain/gamification/stamp.ts';
import { describeStampScan, processStampScan } from '../src/domain/nfc/stampScan.ts';
import { createSimulatedNfcReader } from '../src/nfc/SimulatedNfcReader.ts';
import { FakeClock } from './gamificationFakes.mjs';
import { createTempDatabase } from './sqliteHarness.mjs';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PLAYER = { userId: DEMO_USERS[0].id, eventoId: DEMO_EVENTO.id };
const STAND = DEMO_STANDS[0];
const tagOf = (predicate) => DEMO_NFC_TAGS.find(predicate).uid;
const STAND_TAG = tagOf((tag) => tag.stand_id === STAND.id);
const WRISTBAND_TAG = tagOf((tag) => tag.type === 'USER_WRISTBAND');
const SALA = DEMO_ZONES.find((zona) => zona.required_role !== 'VIP');
const SALA_VIP = DEMO_ZONES.find((zona) => zona.required_role === 'VIP');
const DOOR_TAG = tagOf((tag) => tag.type === 'ZONE_CHECKPOINT' && tag.zone_id === SALA.id);
/** La sala VIP no tiene pegatina en el seed (Spec 17): el test le pone una para comprobarlo. */
const VIP_TAG = '04:C1:00:00:00:99';

async function createSeededDatabase() {
  const temp = createTempDatabase('your-way-stamps-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = true;
  try {
    await initializeAppDatabase(temp.database);
  } finally {
    globalThis.__DEV__ = wasDev;
  }
  // El seed trae sellos de la demo: se parte de un pasaporte vacío para este asistente.
  temp.sqlite.prepare('DELETE FROM user_stamps WHERE user_id = ?').run(PLAYER.userId);
  return temp;
}

const count = (sqlite, sql, ...params) => sqlite.prepare(sql).get(...params).n;

/** Escaneo con el lector simulado, eligiendo la etiqueta `uid` (o cancelando con `null`). */
async function scanWith(database, uid) {
  const reader = createSimulatedNfcReader();
  const deps = {
    reader,
    tags: new NfcTagRepository(database),
    stamps: new StampRepository(database),
    retos: new RetoRepository(database),
  };
  const pending = processStampScan(deps, PLAYER);
  if (uid === null) await reader.cancel();
  else reader.choose(uid);
  return pending;
}

// --- reglas puras ----------------------------------------------------------------------

test('decideStamp exige un estand activo del evento y detecta el sello repetido', () => {
  const stand = { id: 's1', name: 'Tech', evento_id: 'e1' };
  const stamp = createStamp({ id: 'x', userId: 'u', standId: 's1', eventoId: 'e1', scannedAt: 't' });
  assert.equal(decideStamp(null, 'e1', null), 'STAND_UNAVAILABLE');
  assert.equal(decideStamp({ ...stand, evento_id: 'e2' }, 'e1', null), 'STAND_UNAVAILABLE');
  assert.equal(decideStamp({ ...stand, deleted_at: '2026-12-01T00:00:00Z' }, 'e1', null), 'STAND_UNAVAILABLE');
  assert.equal(decideStamp(stand, 'e1', stamp), 'ALREADY_STAMPED');
  assert.equal(decideStamp(stand, 'e1', null), 'NEW_STAMP');
});

test('[US-13.5] createStamp ya no usa la trivia: siempre SKIPPED y sin multiplicador', () => {
  const stamp = createStamp({ id: 'x', userId: 'u', standId: 's', eventoId: 'e', scannedAt: 't' });
  assert.equal(stamp.trivia_result, 'SKIPPED');
  assert.equal(stamp.trivia_answered_at, null);
  assert.equal(stamp.applied_multiplier, 1);
});

// --- StampRepository con SQLite real ---------------------------------------------------

test('StampRepository guarda el sello con UUID v4, synced = 0 y sin XP (Spec 17)', async () => {
  const temp = await createSeededDatabase();
  try {
    const result = await new StampRepository(temp.database).stampStand({ ...PLAYER, standId: STAND.id });

    assert.equal(result.kind, 'NEW_STAMP');
    assert.deepEqual(result.stand, { id: STAND.id, name: STAND.name });
    assert.match(result.stamp.id, UUID_V4);
    const row = temp.sqlite.prepare('SELECT * FROM user_stamps WHERE id = ?').get(result.stamp.id);
    assert.equal(row.synced, 0);
    assert.equal(row.user_id, PLAYER.userId);
    assert.equal(row.evento_id, PLAYER.eventoId);

    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM xp_transactions'), 0);
  } finally {
    temp.cleanup();
  }
});

test('StampRepository no duplica el sello al escanear dos veces', async () => {
  const temp = await createSeededDatabase();
  try {
    const repository = new StampRepository(temp.database);
    const first = await repository.stampStand({ ...PLAYER, standId: STAND.id });
    const second = await repository.stampStand({ ...PLAYER, standId: STAND.id });

    assert.equal(second.kind, 'ALREADY_STAMPED');
    assert.equal(second.stamp.id, first.stamp.id);
    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM user_stamps WHERE user_id = ?', PLAYER.userId), 1);
    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM xp_transactions'), 0);
  } finally {
    temp.cleanup();
  }
});

test('StampRepository convierte la carrera contra el UNIQUE en ALREADY_STAMPED', async () => {
  const temp = await createSeededDatabase();
  try {
    const winner = await new StampRepository(temp.database).stampStand({ ...PLAYER, standId: STAND.id });

    // La primera consulta de user_stamps "no ve" el sello, como si otra lectura lo hubiera
    // guardado justo después: el INSERT choca con el UNIQUE y se repite la operación.
    let staleReads = 1;
    const racing = {
      ...temp.database,
      getFirstAsync: async (sql, ...params) => {
        if (staleReads > 0 && sql.includes('FROM user_stamps')) {
          staleReads -= 1;
          return null;
        }
        return temp.database.getFirstAsync(sql, ...params);
      },
    };
    const result = await new StampRepository(racing).stampStand({ ...PLAYER, standId: STAND.id });

    assert.equal(result.kind, 'ALREADY_STAMPED');
    assert.equal(result.stamp.id, winner.stamp.id);
    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM xp_transactions'), 0);
  } finally {
    temp.cleanup();
  }
});

test('StampRepository no sella estands borrados ni de otro evento', async () => {
  const temp = await createSeededDatabase();
  try {
    const repository = new StampRepository(temp.database);
    assert.deepEqual(
      await repository.stampStand({ ...PLAYER, eventoId: '00000000-0000-4000-8000-0000000000ff', standId: STAND.id }),
      { kind: 'STAND_UNAVAILABLE' },
    );
    temp.sqlite.prepare("UPDATE stands SET deleted_at = '2026-12-01T00:00:00Z' WHERE id = ?").run(STAND.id);
    assert.deepEqual(await repository.stampStand({ ...PLAYER, standId: STAND.id }), { kind: 'STAND_UNAVAILABLE' });
    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM user_stamps WHERE user_id = ?', PLAYER.userId), 0);
  } finally {
    temp.cleanup();
  }
});

// --- escáner completo con el lector simulado (sin red) ---------------------------------

test('escanear el punto NFC de un estand da el sello y el estand queda sin valorar', async () => {
  const temp = await createSeededDatabase();
  try {
    const result = await scanWith(temp.database, STAND_TAG);
    // El estand demo tiene un logro configurable (Spec 12): se consigue con el sello.
    const { logros, ...resto } = result;
    assert.deepEqual(resto, { kind: 'NEW_STAMP', stand: { id: STAND.id, name: STAND.name } });
    assert.deepEqual(logros.map((logro) => logro.nombre), ['Primer contacto']);

    // «Ahora no»: no hay valoración, y el sello permite valorarlo después (Spec 10).
    const ratings = new RatingRepository(temp.database);
    assert.equal(await ratings.getRating(PLAYER.userId, STAND.id), null);
    const rating = await ratings.rateStand({ userId: PLAYER.userId, standId: STAND.id, score: 4 });
    assert.equal(rating.stars, 4);
  } finally {
    temp.cleanup();
  }
});

test('reescanear el mismo estand muestra «Ya tenías este sello» sin error', async () => {
  const temp = await createSeededDatabase();
  try {
    await scanWith(temp.database, STAND_TAG);
    const again = await scanWith(temp.database, STAND_TAG);
    assert.equal(again.kind, 'ALREADY_STAMPED');
    assert.equal(describeStampScan(again).title, 'Ya tenías este sello');
    assert.equal(describeStampScan(again).tone, 'info');
  } finally {
    temp.cleanup();
  }
});

test('una pulsera no es un estand y no crea sellos', async () => {
  const temp = await createSeededDatabase();
  try {
    const wristband = await scanWith(temp.database, WRISTBAND_TAG);
    assert.deepEqual(wristband, { kind: 'NOT_A_STAND', tagType: 'USER_WRISTBAND' });
    assert.match(describeStampScan(wristband).message, /Has escaneado una pulsera/);
    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM user_stamps WHERE user_id = ?', PLAYER.userId), 0);
  } finally {
    temp.cleanup();
  }
});

// --- Spec 17: pegatinas de sala ---------------------------------------------------------

const logrosDe = (sqlite) =>
  sqlite
    .prepare(
      `SELECT a.nombre FROM user_achievements u JOIN event_achievements a ON a.id = u.achievement_id
       WHERE u.user_id = ? ORDER BY a.nombre`,
    )
    .all(PLAYER.userId)
    .map((fila) => fila.nombre);

test('[Spec 17] la pegatina de una sala da sus logros una vez, sin sello', async () => {
  const temp = await createSeededDatabase();
  try {
    temp.sqlite.exec('DELETE FROM user_achievements; DELETE FROM event_achievements;');
    temp.sqlite
      .prepare(
        `INSERT INTO event_achievements (id, evento_id, stand_id, zone_id, nombre, descripcion, updated_at)
         VALUES ('e5000000-0000-4000-8000-000000000001', ?, NULL, ?, 'Explorador', NULL, 't')`,
      )
      .run(DEMO_EVENTO.id, SALA.id);

    const primera = await scanWith(temp.database, DOOR_TAG);
    assert.equal(primera.kind, 'ZONE_VISITED');
    assert.deepEqual(primera.logros.map((logro) => logro.nombre), ['Explorador']);
    assert.equal(describeStampScan(primera).title, '¡Logro de sala!');
    assert.match(describeStampScan(primera).message, /Logro conseguido: Explorador/);
    assert.deepEqual(logrosDe(temp.sqlite), ['Explorador']);

    const segunda = await scanWith(temp.database, DOOR_TAG);
    assert.deepEqual(segunda.logros, []);
    assert.equal(describeStampScan(segunda).title, 'Ya tienes los logros de esta sala');
    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM user_stamps WHERE user_id = ?', PLAYER.userId), 0);
  } finally {
    temp.cleanup();
  }
});

test('[Spec 17] una sala sin logros, o VIP, no da nada', async () => {
  const temp = await createSeededDatabase();
  try {
    temp.sqlite.exec('DELETE FROM user_achievements; DELETE FROM event_achievements;');
    temp.sqlite
      .prepare(
        `INSERT INTO event_achievements (id, evento_id, stand_id, zone_id, nombre, descripcion, updated_at)
         VALUES ('e5000000-0000-4000-8000-000000000002', ?, NULL, ?, 'Lounge', NULL, 't')`,
      )
      .run(DEMO_EVENTO.id, SALA_VIP.id);
    temp.sqlite
      .prepare(
        `INSERT INTO nfc_tags (id, uid, type, user_id, stand_id, zone_id, evento_id)
         VALUES ('e5000000-0000-4000-8000-000000000099', ?, 'ZONE_CHECKPOINT', NULL, NULL, ?, ?)`,
      )
      .run(VIP_TAG, SALA_VIP.id, DEMO_EVENTO.id);

    const sinLogros = await scanWith(temp.database, DOOR_TAG);
    assert.equal(sinLogros.kind, 'ZONE_WITHOUT_ACHIEVEMENTS');
    assert.equal(describeStampScan(sinLogros).title, 'Esta sala no tiene logros');

    const vip = await scanWith(temp.database, VIP_TAG);
    assert.equal(vip.kind, 'ZONE_WITHOUT_ACHIEVEMENTS');
    assert.match(describeStampScan(vip).message, /sala VIP/);
    assert.deepEqual(logrosDe(temp.sqlite), []);
  } finally {
    temp.cleanup();
  }
});

test('una etiqueta desconocida o una lectura cancelada no escriben nada', async () => {
  const temp = await createSeededDatabase();
  try {
    assert.deepEqual(await scanWith(temp.database, '04:FF:FF:FF:FF:FF'), { kind: 'UNKNOWN_TAG' });
    const cancelled = await scanWith(temp.database, null);
    assert.deepEqual(cancelled, { kind: 'CANCELLED' });
    assert.equal(describeStampScan(cancelled), null);
    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM user_stamps WHERE user_id = ?', PLAYER.userId), 0);
  } finally {
    temp.cleanup();
  }
});

test('[US-16.4] un uid sacado de un texto NDEF no sella aunque sea el de un estand', async () => {
  const temp = await createSeededDatabase();
  try {
    const reader = {
      kind: 'REAL',
      readTag: async () => ({ uid: STAND_TAG, source: 'NDEF', techTypes: [], ndefTexts: [], pulsera: { ok: false } }),
      cancel: async () => {},
    };
    const deps = {
      reader,
      tags: new NfcTagRepository(temp.database),
      stamps: new StampRepository(temp.database),
      retos: new RetoRepository(temp.database),
    };
    assert.deepEqual(await processStampScan(deps, PLAYER), { kind: 'READ_FAILED', reason: 'UNREADABLE' });
    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM user_stamps WHERE user_id = ?', PLAYER.userId), 0);
  } finally {
    temp.cleanup();
  }
});

test('[US-16.4] una pegatina asignada en otro evento no sella en este', async () => {
  const temp = await createSeededDatabase();
  try {
    temp.sqlite
      .prepare(`UPDATE nfc_tags SET evento_id = 'e1600000-0000-4000-8000-000000000001' WHERE uid = ?`)
      .run(STAND_TAG);
    assert.deepEqual(await scanWith(temp.database, STAND_TAG), { kind: 'UNKNOWN_TAG' });
    assert.equal(count(temp.sqlite, 'SELECT COUNT(*) AS n FROM user_stamps WHERE user_id = ?', PLAYER.userId), 0);
  } finally {
    temp.cleanup();
  }
});

test('describeStampScan: sello nuevo con vibración de éxito; el resto, aviso con texto', () => {
  const stand = { id: 's1', name: 'Tech Solutions' };
  const nuevo = describeStampScan({ kind: 'NEW_STAMP', stand, logros: [] });
  assert.deepEqual(
    { tone: nuevo.tone, haptic: nuevo.haptic, title: nuevo.title, message: nuevo.message },
    {
      tone: 'success',
      haptic: 'success',
      title: '¡Sello conseguido!',
      message: 'Has conseguido el sello de Tech Solutions.',
    },
  );
  assert.equal(nuevo.announcement, '¡Sello conseguido! Has conseguido el sello de Tech Solutions.');
  assert.equal(
    describeStampScan({ kind: 'UNKNOWN_TAG' }).announcement,
    'Etiqueta desconocida. Esta etiqueta no pertenece a ningún estand del evento.',
  );

  for (const result of [
    { kind: 'ALREADY_STAMPED', stand },
    { kind: 'UNKNOWN_TAG' },
    { kind: 'STAND_UNAVAILABLE' },
    { kind: 'READ_FAILED', reason: 'TIMEOUT' },
  ]) {
    const view = describeStampScan(result);
    assert.equal(view.haptic, 'warning', result.kind);
    assert.ok(view.message.length > 0);
    assert.notEqual(view.icon, nuevo.icon, 'el icono distingue el resultado sin depender del color');
  }
});

test('[US-13.7] anunciarSelloConseguido publica STAMP_SUCCESS con la hora del reloj', () => {
  const bus = createEventBus();
  const avisos = [];
  bus.subscribe('HapticFeedbackRequested', (payload) => avisos.push(payload));

  anunciarSelloConseguido(bus, new FakeClock('2026-12-05T09:30:00.000Z'));

  assert.deepEqual(avisos, [{ v: 1, kind: 'STAMP_SUCCESS', requestedAt: '2026-12-05T09:30:00.000Z' }]);
});
