import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyTagRow,
  encodeYourWayNdef,
  identifyTag,
  normalizeTagUid,
  parseYourWayNdef,
  resolveTagUid,
} from '../src/domain/nfc/nfcTag.ts';
import { NfcReadError } from '../src/domain/nfc/nfcReader.ts';
import { createSimulatedNfcReader } from '../src/nfc/SimulatedNfcReader.ts';
import { createAutoNfcReader } from '../src/nfc/AutoNfcReader.ts';

const NTAG_UID = '04A1B2C3D4E580';
const base = { user_id: null, stand_id: null, zone_id: null };

/** `NfcTagLookupPort` en memoria que, como el repositorio, compara uid normalizados. */
function lookupOf(rows) {
  const calls = [];
  return {
    calls,
    findByUid: async (uid) => {
      calls.push(uid);
      return rows.find((row) => normalizeTagUid(row.uid) === uid) ?? null;
    },
  };
}

// --- normalización ---------------------------------------------------------------------

test('normalizeTagUid quita separadores, pasa a mayúsculas y acepta de 4 a 10 bytes', () => {
  assert.equal(normalizeTagUid('04:a1:b2:c3:d4:e5:80'), NTAG_UID);
  assert.equal(normalizeTagUid('04 a1-b2 c3'), '04A1B2C3');
  // Formato de las etiquetas del seed (6 bytes).
  assert.equal(normalizeTagUid('04:A1:00:00:00:0A'), '04A10000000A');
  assert.equal(normalizeTagUid('04A1B2C3D4E5F60718AB'), '04A1B2C3D4E5F60718AB');
});

test('normalizeTagUid rechaza UID vacíos, no hexadecimales o de longitud inválida', () => {
  for (const invalid of [null, undefined, '', '04A1B2', '04A1B2C3D', '04A1B2C3D4E5F60718ABCD', 'tag-user-ana']) {
    assert.equal(normalizeTagUid(invalid), null, String(invalid));
  }
});

test('el registro NDEF de Your Way se codifica y decodifica de ida y vuelta', () => {
  assert.equal(parseYourWayNdef(encodeYourWayNdef(NTAG_UID)), NTAG_UID);
  assert.equal(parseYourWayNdef('https://example.com'), null);
  assert.equal(parseYourWayNdef('yourway:w:no-hex'), null);
});

test('identifyTag prefiere el UID físico y usa NDEF como respaldo', () => {
  assert.deepEqual(
    identifyTag({ id: NTAG_UID, techTypes: [], ndefTexts: [encodeYourWayNdef('04000000')] }),
    { uid: NTAG_UID, source: 'HARDWARE' },
  );
  assert.deepEqual(
    identifyTag({ id: null, techTypes: [], ndefTexts: ['hola', encodeYourWayNdef(NTAG_UID)] }),
    { uid: NTAG_UID, source: 'NDEF' },
  );
  assert.equal(identifyTag({ id: null, techTypes: [], ndefTexts: ['hola'] }), null);
});

// --- resolución contra nfc_tags --------------------------------------------------------

test('resolveTagUid devuelve el tipo y el id asociado de cada clase de etiqueta', async () => {
  const lookup = lookupOf([
    { ...base, uid: '04:A1:00:00:00:01', type: 'USER_WRISTBAND', user_id: 'u1' },
    { ...base, uid: '04:B1:00:00:00:01', type: 'STAND_POINT', stand_id: 's1' },
    { ...base, uid: '04:C1:00:00:00:01', type: 'ZONE_CHECKPOINT', zone_id: 'z1' },
  ]);

  assert.deepEqual(await resolveTagUid('04:A1:00:00:00:01', lookup), {
    ok: true,
    tag: { type: 'USER_WRISTBAND', uid: '04A100000001', userId: 'u1' },
  });
  assert.deepEqual(await resolveTagUid('04B100000001', lookup), {
    ok: true,
    tag: { type: 'STAND_POINT', uid: '04B100000001', standId: 's1' },
  });
  assert.deepEqual(await resolveTagUid('04-c1-00-00-00-01', lookup), {
    ok: true,
    tag: { type: 'ZONE_CHECKPOINT', uid: '04C100000001', zoneId: 'z1' },
  });
  // El puerto siempre recibe el uid normalizado.
  assert.deepEqual(lookup.calls, ['04A100000001', '04B100000001', '04C100000001']);
});

test('resolveTagUid devuelve UNKNOWN_TAG para un uid que no está en nfc_tags', async () => {
  assert.deepEqual(await resolveTagUid('04:FF:FF:FF:FF:FF', lookupOf([])), {
    ok: false,
    error: 'UNKNOWN_TAG',
    uid: '04FFFFFFFFFF',
  });
});

test('resolveTagUid devuelve INVALID_UID sin consultar la base si el uid no es válido', async () => {
  const lookup = lookupOf([]);
  assert.deepEqual(await resolveTagUid('no-es-un-uid', lookup), {
    ok: false,
    error: 'INVALID_UID',
    uid: 'no-es-un-uid',
  });
  assert.equal(lookup.calls.length, 0);
});

test('classifyTagRow marca INCONSISTENT_TAG si falta la clave que exige el tipo', () => {
  // Cada fila lleva la clave de otro tipo, nunca la suya.
  const rows = [
    { ...base, uid: NTAG_UID, type: 'USER_WRISTBAND', stand_id: 'x' },
    { ...base, uid: NTAG_UID, type: 'STAND_POINT', zone_id: 'x' },
    { ...base, uid: NTAG_UID, type: 'ZONE_CHECKPOINT', user_id: 'x' },
  ];
  for (const row of rows) {
    assert.deepEqual(classifyTagRow(NTAG_UID, row), {
      ok: false,
      error: 'INCONSISTENT_TAG',
      uid: NTAG_UID,
    });
  }
});

// --- adaptador simulado ----------------------------------------------------------------

test('el lector simulado espera a que se elija una etiqueta y devuelve su uid normalizado', async () => {
  const reader = createSimulatedNfcReader();
  const avisos = [];
  reader.subscribe(() => avisos.push(reader.isWaiting()));

  assert.equal(reader.kind, 'SIMULATED');
  assert.equal(await reader.getAvailability(), 'READY');
  assert.equal(reader.isWaiting(), false);

  const lectura = reader.readTag();
  assert.equal(reader.isWaiting(), true);
  reader.choose('04:B1:00:00:00:02');

  assert.deepEqual(await lectura, {
    uid: '04B100000002',
    source: 'SIMULATED',
    techTypes: [],
    ndefTexts: [],
    pulsera: { ok: false, motivo: 'UNKNOWN_RECORD' },
  });
  assert.equal(reader.isWaiting(), false);
  assert.deepEqual(avisos, [true, false]);
});

test('el lector simulado rechaza con CANCELLED, UNREADABLE o FAILED (lectura doble)', async () => {
  const reader = createSimulatedNfcReader();

  const cancelada = reader.readTag();
  await assert.rejects(reader.readTag(), (error) => error instanceof NfcReadError && error.reason === 'FAILED');
  await reader.cancel();
  await assert.rejects(cancelada, (error) => error instanceof NfcReadError && error.reason === 'CANCELLED');

  const invalida = reader.readTag();
  reader.choose('no-hex');
  await assert.rejects(invalida, (error) => error.reason === 'UNREADABLE');

  // Sin lectura en curso, elegir o cancelar no hace nada.
  reader.choose('04:A1:00:00:00:01');
  await reader.cancel();
  assert.equal(reader.isWaiting(), false);
});

// --- elección automática del adaptador -------------------------------------------------

function fakeReal(availability) {
  return {
    kind: 'REAL',
    checks: 0,
    async getAvailability() {
      this.checks += 1;
      return availability;
    },
    readTag: async () => ({ uid: NTAG_UID, source: 'HARDWARE', techTypes: ['NfcA'], ndefTexts: [] }),
    cancel: async () => {},
    openSettings: async () => {},
  };
}

test('el lector automático usa el real si hay NFC, aunque esté desactivado', async () => {
  for (const availability of ['READY', 'DISABLED']) {
    const real = fakeReal(availability);
    const auto = createAutoNfcReader({ real, simulated: createSimulatedNfcReader(), allowSimulation: true });
    assert.equal(await auto.resolveKind(), 'REAL');
    assert.equal(await auto.getAvailability(), availability);
    assert.equal((await auto.readTag()).source, 'HARDWARE');
  }
});

test('el lector automático pasa al simulado sin hardware solo si se permite simular', async () => {
  const simulated = createSimulatedNfcReader();
  const enDesarrollo = createAutoNfcReader({ real: fakeReal('UNSUPPORTED'), simulated, allowSimulation: true });
  assert.equal(await enDesarrollo.resolveKind(), 'SIMULATED');
  assert.equal(enDesarrollo.kind, 'SIMULATED');
  assert.equal(await enDesarrollo.getAvailability(), 'READY');

  const enProduccion = createAutoNfcReader({ real: fakeReal('UNSUPPORTED'), simulated, allowSimulation: false });
  assert.equal(await enProduccion.resolveKind(), 'REAL');
  assert.equal(await enProduccion.getAvailability(), 'UNSUPPORTED');
});

test('el lector automático comprueba el hardware una sola vez y permite forzar el simulado', async () => {
  const real = fakeReal('READY');
  const simulated = createSimulatedNfcReader();
  const auto = createAutoNfcReader({ real, simulated, allowSimulation: true });

  await auto.getAvailability();
  await auto.resolveKind();
  assert.equal(real.checks, 2, 'una para elegir y otra pedida por la pantalla');

  await auto.setForceSimulated(true);
  assert.equal(await auto.resolveKind(), 'SIMULATED');
  const lectura = auto.readTag();
  await new Promise((resolve) => setImmediate(resolve));
  simulated.choose('04:C1:00:00:00:03');
  assert.equal((await lectura).uid, '04C100000003');

  await auto.setForceSimulated(false);
  assert.equal(await auto.resolveKind(), 'REAL');
});
