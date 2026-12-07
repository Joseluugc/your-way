import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BYTES_MENSAJE_PULSERA,
  buscarRegistroPulsera,
  bytesMensajeTexto,
  codificarRegistroPulsera,
  contieneRegistroPulsera,
  interpretarRegistroPulsera,
} from '../src/domain/nfc/pulseraNdef.ts';
import { encodeYourWayNdef } from '../src/domain/nfc/nfcTag.ts';
import { NfcReadError, NfcWriteError } from '../src/domain/nfc/nfcReader.ts';
import { grabarPulseraEnSesion } from '../src/domain/nfc/escrituraPulsera.ts';
import { createSimulatedNfcReader, SIMULATED_NDEF_CAPACITY } from '../src/nfc/SimulatedNfcReader.ts';
import { createAutoNfcReader } from '../src/nfc/AutoNfcReader.ts';

const USER_ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';
const EVENTO_ID = '0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d';
const REGISTRO = { userId: USER_ID, eventoId: EVENTO_ID };
const TEXTO = `yourway:p1:${USER_ID}:${EVENTO_ID}`;
const NTAG_UID = '04A1B2C3D4E580';

// --- códec del registro p1 -------------------------------------------------------------

test('codifica el registro p1 con user_id y evento_id en minúsculas', () => {
  assert.equal(codificarRegistroPulsera(REGISTRO), TEXTO);
  assert.equal(
    codificarRegistroPulsera({ userId: USER_ID.toUpperCase(), eventoId: EVENTO_ID.toUpperCase() }),
    TEXTO,
  );
});

test('codificar rechaza identificadores que no son UUID v4', () => {
  for (const registro of [
    { userId: 'ana@example.com', eventoId: EVENTO_ID },
    { userId: USER_ID, eventoId: '' },
    { userId: '6f1c2a4e-8b3d-1c5e-9f7a-1b2c3d4e5f60', eventoId: EVENTO_ID },
  ]) {
    assert.throws(() => codificarRegistroPulsera(registro), RangeError);
  }
});

test('interpreta un registro válido y lo que codifica vuelve igual', () => {
  assert.deepEqual(interpretarRegistroPulsera(TEXTO), { ok: true, userId: USER_ID, eventoId: EVENTO_ID });
  assert.deepEqual(
    interpretarRegistroPulsera(codificarRegistroPulsera(REGISTRO)),
    { ok: true, ...REGISTRO },
  );
});

test('el prefijo y la versión no distinguen mayúsculas, y los UUID salen en minúsculas', () => {
  const resultado = interpretarRegistroPulsera(
    `  YourWay:P1:${USER_ID.toUpperCase()}:${EVENTO_ID.toUpperCase()}\n`,
  );
  assert.deepEqual(resultado, { ok: true, userId: USER_ID, eventoId: EVENTO_ID });
});

test('otra versión de pulsera es UNSUPPORTED_VERSION', () => {
  for (const texto of [`yourway:p2:${USER_ID}:${EVENTO_ID}`, 'yourway:P17:lo-que-sea']) {
    assert.deepEqual(interpretarRegistroPulsera(texto), { ok: false, motivo: 'UNSUPPORTED_VERSION' });
  }
});

test('texto ajeno, punto fijo o UUID inválidos son UNKNOWN_RECORD', () => {
  for (const texto of [
    '',
    'hola',
    'https://example.com',
    encodeYourWayNdef(NTAG_UID),
    `yourway:p1:${USER_ID}`,
    `yourway:p1:${USER_ID}:${EVENTO_ID}:extra`,
    `yourway:p1:no-es-uuid:${EVENTO_ID}`,
    `yourway:p1:${USER_ID}:`,
    `yourway:px:${USER_ID}:${EVENTO_ID}`,
  ]) {
    assert.deepEqual(interpretarRegistroPulsera(texto), { ok: false, motivo: 'UNKNOWN_RECORD' }, texto);
  }
});

test('el resultado solo lleva identificadores opacos, sin datos personales', () => {
  const resultado = interpretarRegistroPulsera(TEXTO);
  assert.deepEqual(Object.keys(resultado).sort(), ['eventoId', 'ok', 'userId']);
  assert.doesNotMatch(TEXTO, /@|nombre|name|empresa|company|rol|role/i);
});

test('buscar el registro entre varios textos NDEF', () => {
  assert.deepEqual(buscarRegistroPulsera([]), { ok: false, motivo: 'UNKNOWN_RECORD' });
  assert.deepEqual(buscarRegistroPulsera(['hola', TEXTO]), { ok: true, ...REGISTRO });
  assert.deepEqual(
    buscarRegistroPulsera(['hola', `yourway:p2:${USER_ID}:${EVENTO_ID}`]),
    { ok: false, motivo: 'UNSUPPORTED_VERSION' },
  );
  assert.equal(contieneRegistroPulsera([TEXTO], REGISTRO), true);
  assert.equal(contieneRegistroPulsera([TEXTO], { userId: EVENTO_ID, eventoId: USER_ID }), false);
});

test('el registro ocupa 91 bytes y cabe en una NTAG213', () => {
  assert.equal(BYTES_MENSAJE_PULSERA, 91);
  assert.equal(bytesMensajeTexto(TEXTO), 91);
  assert.ok(BYTES_MENSAJE_PULSERA <= SIMULATED_NDEF_CAPACITY);
  // Payload ≥ 256 bytes: la longitud pasa a ocupar 4 bytes. «ñ» ocupa 2 bytes en UTF-8.
  assert.equal(bytesMensajeTexto('a'.repeat(300)), 1 + 1 + 4 + 1 + 1 + 2 + 300);
  assert.equal(bytesMensajeTexto('ñ'), 1 + 1 + 1 + 1 + 1 + 2 + 2);
});

// --- flujo de grabación con una sesión falsa -------------------------------------------

function fakeSession({
  tagId = NTAG_UID,
  status = { kind: 'READ_WRITE', capacity: 137 },
  reread,
  writeError,
} = {}) {
  const calls = [];
  let stored = [];
  return {
    calls,
    tagId,
    async ndefStatus() {
      calls.push('status');
      return status;
    },
    async writeText(text) {
      calls.push(`write:${text}`);
      if (writeError) throw writeError;
      stored = [text];
    },
    async readTexts() {
      calls.push('read');
      return reread ?? stored;
    },
  };
}

function preparar(plan, llamadas = []) {
  return async (uid) => {
    llamadas.push(uid);
    return plan;
  };
}

async function rejectsWith(promise, reason) {
  await assert.rejects(promise, (error) => error instanceof NfcWriteError && error.reason === reason);
}

test('graba el registro, lo relee y devuelve el UID normalizado y el valor del plan', async () => {
  const session = fakeSession({ tagId: '04:a1:b2:c3:d4:e5:80' });
  const llamadas = [];
  const resultado = await grabarPulseraEnSesion(
    session,
    preparar({ write: true, record: REGISTRO, value: 'vinculada' }, llamadas),
  );
  assert.deepEqual(resultado, { uid: NTAG_UID, written: true, value: 'vinculada' });
  assert.deepEqual(llamadas, [NTAG_UID]);
  assert.deepEqual(session.calls, ['status', `write:${TEXTO}`, 'read']);
});

test('si el plan rechaza la pulsera, no se escribe nada', async () => {
  const session = fakeSession();
  const resultado = await grabarPulseraEnSesion(
    session,
    preparar({ write: false, value: 'pulsera_de_otro' }),
  );
  assert.deepEqual(resultado, { uid: NTAG_UID, written: false, value: 'pulsera_de_otro' });
  assert.deepEqual(session.calls, ['status']);
});

test('sin UID de hardware: UNREADABLE sin preparar ni escribir', async () => {
  for (const tagId of [null, 'no-hex', '04A1']) {
    const session = fakeSession({ tagId });
    const llamadas = [];
    await rejectsWith(
      grabarPulseraEnSesion(session, preparar({ write: true, record: REGISTRO, value: null }, llamadas)),
      'UNREADABLE',
    );
    assert.deepEqual(llamadas, []);
    assert.deepEqual(session.calls, []);
  }
});

test('no escribible, protegida o sin espacio fallan antes de preparar', async () => {
  const casos = [
    [{ kind: 'NOT_SUPPORTED' }, 'NOT_WRITABLE'],
    [{ kind: 'READ_ONLY' }, 'READ_ONLY'],
    [{ kind: 'READ_WRITE', capacity: 46 }, 'NO_SPACE'],
    [{ kind: 'READ_WRITE', capacity: BYTES_MENSAJE_PULSERA - 1 }, 'NO_SPACE'],
  ];
  for (const [status, reason] of casos) {
    const session = fakeSession({ status });
    const llamadas = [];
    await rejectsWith(
      grabarPulseraEnSesion(session, preparar({ write: true, record: REGISTRO, value: null }, llamadas)),
      reason,
    );
    assert.deepEqual(llamadas, [], reason);
    assert.deepEqual(session.calls, ['status'], reason);
  }
  // Con la capacidad justa sí se graba.
  const justa = fakeSession({ status: { kind: 'READ_WRITE', capacity: BYTES_MENSAJE_PULSERA } });
  const resultado = await grabarPulseraEnSesion(justa, preparar({ write: true, record: REGISTRO, value: 1 }));
  assert.equal(resultado.written, true);
});

test('si al releer no está el registro escrito: UNKNOWN_RECORD', async () => {
  for (const reread of [[], ['hola'], [`yourway:p1:${EVENTO_ID}:${USER_ID}`]]) {
    await rejectsWith(
      grabarPulseraEnSesion(
        fakeSession({ reread }),
        preparar({ write: true, record: REGISTRO, value: null }),
      ),
      'UNKNOWN_RECORD',
    );
  }
});

test('los errores de preparar y de escribir se propagan sin cambiar', async () => {
  const errorRed = new Error('sin red');
  const session = fakeSession();
  await assert.rejects(
    grabarPulseraEnSesion(session, async () => {
      throw errorRed;
    }),
    (error) => error === errorRed,
  );
  assert.deepEqual(session.calls, ['status']);

  const errorEscritura = new NfcWriteError('FAILED', 'se retiró');
  await assert.rejects(
    grabarPulseraEnSesion(
      fakeSession({ writeError: errorEscritura }),
      preparar({ write: true, record: REGISTRO, value: null }),
    ),
    (error) => error === errorEscritura,
  );
});

// --- adaptador simulado ----------------------------------------------------------------

/** Espera a que el lector simulado tenga una operación esperando etiqueta. */
async function esperarEspera(reader) {
  while (!reader.isWaiting()) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('el simulado lee el registro p1 de la etiqueta elegida', async () => {
  const reader = createSimulatedNfcReader();
  const lectura = reader.readTag();
  assert.equal(reader.waitingMode(), 'READ');
  reader.choose('04:A1:00:00:00:01', [TEXTO]);
  const resultado = await lectura;
  assert.equal(resultado.uid, '04A100000001');
  assert.deepEqual(resultado.pulsera, { ok: true, ...REGISTRO });

  const sinRegistro = reader.readTag();
  reader.choose('04:B1:00:00:00:01');
  assert.deepEqual((await sinRegistro).pulsera, { ok: false, motivo: 'UNKNOWN_RECORD' });
});

test('el simulado graba una pulsera nueva y una lectura posterior devuelve user_id y evento_id', async () => {
  const reader = createSimulatedNfcReader({ newUid: () => '04112233445566' });
  const escritura = reader.writeWristband(async (uid) => ({
    write: true,
    record: REGISTRO,
    value: uid,
  }));
  assert.equal(reader.waitingMode(), 'WRITE');
  reader.chooseNewWristband();
  assert.deepEqual(await escritura, { uid: '04112233445566', written: true, value: '04112233445566' });
  assert.equal(reader.isWaiting(), false);

  // Reescribe una pulsera que ya tenía otro registro: gana lo grabado.
  const lectura = reader.readTag();
  reader.choose('04:11:22:33:44:55:66', [`yourway:p1:${EVENTO_ID}:${USER_ID}`]);
  const leida = await lectura;
  assert.deepEqual(leida.ndefTexts, [TEXTO]);
  assert.deepEqual(leida.pulsera, { ok: true, userId: USER_ID, eventoId: EVENTO_ID });
});

test('el simulado no graba si el plan lo rechaza y cancela con CANCELLED tipado', async () => {
  const reader = createSimulatedNfcReader({ newUid: () => '04AABBCCDDEEFF' });
  const rechazada = reader.writeWristband(async () => ({ write: false, value: 'pulsera_de_otro' }));
  reader.chooseNewWristband();
  assert.deepEqual(await rechazada, { uid: '04AABBCCDDEEFF', written: false, value: 'pulsera_de_otro' });
  const lectura = reader.readTag();
  reader.choose('04AABBCCDDEEFF');
  assert.deepEqual((await lectura).ndefTexts, []);

  const cancelada = reader.writeWristband(async () => ({ write: true, record: REGISTRO, value: null }));
  await reader.cancel();
  await rejectsWith(cancelada, 'CANCELLED');

  const lecturaCancelada = reader.readTag();
  await reader.cancel();
  await assert.rejects(
    lecturaCancelada,
    (error) => error instanceof NfcReadError && error.reason === 'CANCELLED',
  );
});

test('el simulado admite una sola operación a la vez y rechaza UID inválidos al grabar', async () => {
  const reader = createSimulatedNfcReader();
  const lectura = reader.readTag();
  await rejectsWith(reader.writeWristband(async () => ({ write: false, value: null })), 'FAILED');
  reader.choose('04:A1:00:00:00:01');
  await lectura;

  const invalida = reader.writeWristband(async () => ({ write: true, record: REGISTRO, value: null }));
  reader.choose('no-hex');
  await rejectsWith(invalida, 'UNREADABLE');
});

test('el lector automático delega la grabación en el adaptador elegido', async () => {
  const simulated = createSimulatedNfcReader({ newUid: () => '04010203040506' });
  const real = {
    kind: 'REAL',
    getAvailability: async () => 'UNSUPPORTED',
    readTag: async () => assert.fail('no debe usarse'),
    writeWristband: async () => assert.fail('no debe usarse'),
    cancel: async () => {},
    openSettings: async () => {},
  };
  const auto = createAutoNfcReader({ real, simulated, allowSimulation: true });
  const escritura = auto.writeWristband(async () => ({ write: true, record: REGISTRO, value: 'ok' }));
  await esperarEspera(simulated);
  simulated.chooseNewWristband();
  assert.deepEqual(await escritura, { uid: '04010203040506', written: true, value: 'ok' });
});
