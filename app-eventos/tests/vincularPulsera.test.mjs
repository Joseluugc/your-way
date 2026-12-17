import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { PulseraRepository } from '../src/database/PulseraRepository.ts';
import { NfcWriteError } from '../src/domain/nfc/nfcReader.ts';
import { codificarRegistroPulsera } from '../src/domain/nfc/pulseraNdef.ts';
import {
  calcularEstadoPulsera,
  describirDesvinculacion,
  describirEstadoPulsera,
  describirVinculacion,
  finalUid,
  vincularPulsera,
} from '../src/domain/nfc/vincularPulsera.ts';
import { puedeVincularPulsera } from '../src/domain/auth/roles.ts';
import { createSimulatedNfcReader } from '../src/nfc/SimulatedNfcReader.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 15, US-15.1 a US-15.3: vincular la pulsera propia sin red.

const EVENTO = 'f1500000-0000-4000-8000-000000000001';
const OTRO_EVENTO = 'f1500000-0000-4000-8000-000000000002';
const ANA = 'f1500000-0000-4000-8000-000000000101';
const LUIS = 'f1500000-0000-4000-8000-000000000102';
const STAND = 'f1500000-0000-4000-8000-000000000201';
const UID_NUEVA = '04112233445566';
const UID_LUIS = '04AA0000000001';
const UID_STAND = '04BB0000000001';
const AHORA = new Date('2026-12-07T10:00:00.000Z');

async function conBase(prueba) {
  const temp = createTempDatabase('your-way-vincular-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database);
    temp.sqlite.exec(`
      INSERT INTO eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, updated_at, sync_status)
        VALUES ('${EVENTO}', 'Evento', '2026-12-07T09:00:00Z', '2026-12-07T20:00:00Z', 'Sala',
                '2026-12-07T09:00:00Z', 'synced');
      INSERT INTO stands (id, name, map_x, map_y, evento_id) VALUES ('${STAND}', 'Estand', 1, 1, '${EVENTO}');
      INSERT INTO nfc_tags (id, uid, type, user_id, stand_id, evento_id) VALUES
        ('f1500000-0000-4000-8000-000000000401', '04:AA:00:00:00:00:01', 'USER_WRISTBAND', '${LUIS}', NULL, '${EVENTO}'),
        ('f1500000-0000-4000-8000-000000000402', '04:BB:00:00:00:00:01', 'STAND_POINT', NULL, '${STAND}', '${EVENTO}');
    `);
    await prueba({ ...temp, repositorio: new PulseraRepository(temp.database) });
  } finally {
    temp.cleanup();
  }
}

let contador = 0;
const newId = () => `f1500000-0000-4000-8000-${String(900 + (contador += 1)).padStart(12, '0')}`;

/** Vincula con el lector simulado eligiendo `uid` cuando la lectura esté esperando. */
async function vincularCon(repositorio, uid, { userId = ANA, reader = createSimulatedNfcReader() } = {}) {
  const promesa = vincularPulsera({
    reader,
    repositorio,
    perfil: { userId, eventoId: EVENTO },
    now: () => AHORA,
    newId,
  });
  while (!reader.isWaiting()) await new Promise((resolve) => setImmediate(resolve));
  reader.choose(uid);
  return promesa;
}

const filasPulsera = (sqlite, userId) =>
  sqlite
    .prepare(
      `SELECT uid, deleted_at, sync_status, rechazo FROM nfc_tags
       WHERE type = 'USER_WRISTBAND' AND user_id = ? ORDER BY created_at, rowid`,
    )
    .all(userId)
    .map((fila) => ({ ...fila }));

test('la migración añade sync_status (synced por defecto) y rechazo a nfc_tags', async () => {
  await conBase(async ({ sqlite }) => {
    assert.deepEqual(filasPulsera(sqlite, LUIS), [
      { uid: '04:AA:00:00:00:00:01', deleted_at: null, sync_status: 'synced', rechazo: null },
    ]);
    assert.throws(() => sqlite.exec(`UPDATE nfc_tags SET sync_status = 'SYNCED'`), /CHECK/);
    assert.throws(() => sqlite.exec(`UPDATE nfc_tags SET rechazo = 'OTRO'`), /CHECK/);
  });
});

test('vincular una pulsera nueva escribe el registro y la guarda pendiente, sin red [US-15.1]', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    const reader = createSimulatedNfcReader();
    const resultado = await vincularCon(repositorio, '04:11:22:33:44:55:66', { reader });
    assert.deepEqual(resultado, { resultado: 'VINCULADA', uid: UID_NUEVA, revinculada: false });
    assert.deepEqual(filasPulsera(sqlite, ANA), [
      { uid: UID_NUEVA, deleted_at: null, sync_status: 'pending', rechazo: null },
    ]);

    // La pulsera lleva ya el registro p1 de Ana.
    const lectura = reader.readTag();
    reader.choose(UID_NUEVA);
    assert.deepEqual((await lectura).pulsera, { ok: true, userId: ANA, eventoId: EVENTO });

    const activa = await repositorio.pulseraActiva(ANA, EVENTO);
    assert.deepEqual(calcularEstadoPulsera(activa, activa), { estado: 'PENDIENTE', uid: UID_NUEVA });
  });
});

test('rechaza la pulsera de otro miembro y un punto fijo sin escribir nada [US-15.1]', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    const reader = createSimulatedNfcReader();
    assert.deepEqual(await vincularCon(repositorio, UID_LUIS, { reader }), {
      resultado: 'PULSERA_DE_OTRO',
      uid: UID_LUIS,
    });
    assert.deepEqual(await vincularCon(repositorio, UID_STAND, { reader }), {
      resultado: 'ETIQUETA_EN_USO',
      uid: UID_STAND,
    });
    assert.deepEqual(filasPulsera(sqlite, ANA), []);

    const lectura = reader.readTag();
    reader.choose(UID_LUIS);
    assert.deepEqual((await lectura).ndefTexts, [], 'no se ha grabado nada');
  });
});

test('la pulsera de otro evento o una liberada sí se pueden vincular', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    sqlite.exec(`
      INSERT INTO nfc_tags (id, uid, type, user_id, evento_id, deleted_at) VALUES
        ('f1500000-0000-4000-8000-000000000403', '04CC0000000001', 'USER_WRISTBAND', '${LUIS}', '${OTRO_EVENTO}', NULL),
        ('f1500000-0000-4000-8000-000000000404', '04DD0000000001', 'USER_WRISTBAND', '${LUIS}', '${EVENTO}', '2026-12-07T08:00:00Z');
    `);
    assert.equal((await vincularCon(repositorio, '04CC0000000001')).resultado, 'VINCULADA');
    const segunda = await vincularCon(repositorio, '04DD0000000001');
    assert.deepEqual(segunda, { resultado: 'VINCULADA', uid: '04DD0000000001', revinculada: true });
  });
});

test('volver a acercar la propia pulsera la regraba sin crear otra fila', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    await vincularCon(repositorio, UID_NUEVA);
    assert.deepEqual(await vincularCon(repositorio, UID_NUEVA), { resultado: 'YA_VINCULADA', uid: UID_NUEVA });
    assert.equal(filasPulsera(sqlite, ANA).length, 1);
  });
});

test('revincular deja la anterior con borrado lógico pendiente y la nueva activa [US-15.2]', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    await vincularCon(repositorio, UID_NUEVA);
    sqlite.exec(`UPDATE nfc_tags SET sync_status = 'synced' WHERE uid = '${UID_NUEVA}'`);

    const resultado = await vincularCon(repositorio, '04998877665544');
    assert.deepEqual(resultado, { resultado: 'VINCULADA', uid: '04998877665544', revinculada: true });
    assert.deepEqual(filasPulsera(sqlite, ANA), [
      { uid: UID_NUEVA, deleted_at: AHORA.toISOString(), sync_status: 'pending', rechazo: null },
      { uid: '04998877665544', deleted_at: null, sync_status: 'pending', rechazo: null },
    ]);
    assert.equal((await repositorio.pulseraActiva(ANA, EVENTO)).uid, '04998877665544');
    assert.match(describirVinculacion(resultado).mensaje, /La pulsera anterior ha dejado de funcionar/);
  });
});

test('al abandonar se liberan las pulseras propias del evento, pendientes de subir [US-15.3]', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    await vincularCon(repositorio, UID_NUEVA);
    sqlite.exec(`UPDATE nfc_tags SET sync_status = 'synced'`);
    assert.equal(await repositorio.liberarPulserasPropias(ANA, EVENTO, AHORA.toISOString()), 1);
    assert.deepEqual(filasPulsera(sqlite, ANA), [
      { uid: UID_NUEVA, deleted_at: AHORA.toISOString(), sync_status: 'pending', rechazo: null },
    ]);
    assert.equal(await repositorio.pulseraActiva(ANA, EVENTO), null);
    // La de Luis no se toca.
    assert.equal(filasPulsera(sqlite, LUIS)[0].deleted_at, null);
    assert.equal(await repositorio.liberarPulserasPropias(ANA, EVENTO, AHORA.toISOString()), 0);
  });
});

test('desvincular sin red ni NFC deja la pulsera liberada y pendiente, y el estado sin vincular', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    await vincularCon(repositorio, UID_NUEVA);
    assert.equal(await repositorio.liberarPulserasPropias(ANA, EVENTO, AHORA.toISOString()), 1);
    assert.deepEqual(filasPulsera(sqlite, ANA), [
      { uid: UID_NUEVA, deleted_at: AHORA.toISOString(), sync_status: 'pending', rechazo: null },
    ]);
    const estado = calcularEstadoPulsera(
      await repositorio.pulseraActiva(ANA, EVENTO),
      await repositorio.ultimaPulsera(ANA, EVENTO),
    );
    assert.deepEqual(estado, { estado: 'SIN_VINCULAR' });
    // Se puede volver a vincular la misma pulsera.
    const otraVez = await vincularCon(repositorio, UID_NUEVA);
    assert.deepEqual(otraVez, { resultado: 'VINCULADA', uid: UID_NUEVA, revinculada: false });
  });
  const respuesta = describirDesvinculacion(UID_NUEVA);
  assert.equal(respuesta.exito, true);
  assert.equal(respuesta.haptic, 'success');
  assert.equal(respuesta.titulo, 'Pulsera desvinculada');
  assert.match(respuesta.mensaje, /···5566 ha dejado de funcionar/);
});

test('si la escritura falla no se guarda nada y cada error tiene su resultado', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    const casos = [
      ['CANCELLED', { resultado: 'CANCELADA' }],
      ['UNSUPPORTED', { resultado: 'NFC_NO_DISPONIBLE' }],
      ['READ_ONLY', { resultado: 'ERROR_ESCRITURA', motivo: 'READ_ONLY' }],
      ['NO_SPACE', { resultado: 'ERROR_ESCRITURA', motivo: 'NO_SPACE' }],
      ['NOT_WRITABLE', { resultado: 'ERROR_ESCRITURA', motivo: 'NOT_WRITABLE' }],
      ['UNKNOWN_RECORD', { resultado: 'ERROR_ESCRITURA', motivo: 'UNKNOWN_RECORD' }],
    ];
    for (const [reason, esperado] of casos) {
      const reader = {
        kind: 'REAL',
        writeWristband: async () => {
          throw new NfcWriteError(reason, reason);
        },
      };
      const resultado = await vincularPulsera({
        reader,
        repositorio,
        perfil: { userId: ANA, eventoId: EVENTO },
        now: () => AHORA,
        newId,
      });
      assert.deepEqual(resultado, esperado, reason);
    }
    assert.deepEqual(filasPulsera(sqlite, ANA), []);
  });
});

test('cancelar la lectura simulada da CANCELADA', async () => {
  await conBase(async ({ repositorio }) => {
    const reader = createSimulatedNfcReader();
    const promesa = vincularPulsera({
      reader,
      repositorio,
      perfil: { userId: ANA, eventoId: EVENTO },
      now: () => AHORA,
      newId,
    });
    while (!reader.isWaiting()) await new Promise((resolve) => setImmediate(resolve));
    await reader.cancel();
    assert.deepEqual(await promesa, { resultado: 'CANCELADA' });
  });
});

test('cada resultado tiene texto, vibración y anuncio; éxito con vibración success', () => {
  const vinculada = describirVinculacion({ resultado: 'VINCULADA', uid: UID_NUEVA, revinculada: false });
  assert.equal(vinculada.exito, true);
  assert.equal(vinculada.haptic, 'success');
  assert.equal(vinculada.icono, '✓');
  assert.match(vinculada.mensaje, /···5566/);
  assert.equal(vinculada.anuncio, `${vinculada.titulo}. ${vinculada.mensaje}`);

  const deOtro = describirVinculacion({ resultado: 'PULSERA_DE_OTRO', uid: UID_LUIS });
  assert.deepEqual([deOtro.exito, deOtro.haptic, deOtro.icono], [false, 'error', '✕']);
  assert.equal(deOtro.mensaje, 'Esta pulsera ya es de otra persona del evento.');
  assert.equal(
    describirVinculacion({ resultado: 'ETIQUETA_EN_USO', uid: UID_STAND }).mensaje,
    'Esta etiqueta ya está en uso en el evento.',
  );
  assert.equal(describirVinculacion({ resultado: 'NFC_NO_DISPONIBLE' }).mensaje, 'Este móvil no tiene NFC.');
  for (const motivo of ['TIMEOUT', 'READ_ONLY', 'NO_SPACE', 'NOT_WRITABLE', 'UNREADABLE', 'FAILED', 'UNKNOWN_RECORD']) {
    const fallo = describirVinculacion({ resultado: 'ERROR_ESCRITURA', motivo });
    assert.equal(fallo.haptic, 'warning');
    assert.ok(fallo.mensaje.length > 0);
  }
});

test('estado de la pulsera: sin vincular, pendiente, vinculada y rechazada', () => {
  const base = {
    id: 'x',
    uid: UID_NUEVA,
    userId: ANA,
    eventoId: EVENTO,
    createdAt: AHORA.toISOString(),
    deletedAt: null,
    syncStatus: 'synced',
    rechazo: null,
  };
  assert.deepEqual(calcularEstadoPulsera(null, null), { estado: 'SIN_VINCULAR' });
  assert.deepEqual(calcularEstadoPulsera(base, base), { estado: 'VINCULADA', uid: UID_NUEVA });
  const rechazada = { ...base, deletedAt: AHORA.toISOString(), rechazo: 'PULSERA_DE_OTRO' };
  assert.deepEqual(calcularEstadoPulsera(null, rechazada), {
    estado: 'RECHAZADA',
    uid: UID_NUEVA,
    motivo: 'PULSERA_DE_OTRO',
  });
  assert.deepEqual(calcularEstadoPulsera(null, { ...base, deletedAt: AHORA.toISOString() }), {
    estado: 'SIN_VINCULAR',
  });
  assert.equal(finalUid(UID_NUEVA), '···5566');
  assert.match(describirEstadoPulsera({ estado: 'PENDIENTE', uid: UID_NUEVA }).detalle, /cuando haya conexión/);
  assert.match(
    describirEstadoPulsera({ estado: 'RECHAZADA', uid: UID_NUEVA, motivo: 'PULSERA_DE_OTRO' }).detalle,
    /otra persona/,
  );
});

test('solo los miembros del evento ven «Mi pulsera», no el ADMIN ni el USER sin evento', () => {
  const perfil = (rol, evento) => ({ id: ANA, nombre: 'Ana', email: 'a@t.com', rol, evento });
  for (const rolEvento of ['STAFF', 'ATTENDEE', 'VIP', 'EXHIBITOR']) {
    assert.equal(puedeVincularPulsera(perfil('USER', { id: EVENTO, titulo: 'E', rol: rolEvento })), true);
  }
  assert.equal(puedeVincularPulsera(perfil('ADMIN', null)), false);
  assert.equal(puedeVincularPulsera(perfil('USER', null)), false);
  assert.equal(puedeVincularPulsera(null), false);
});

test('el registro que se graba es el p1 de la persona y su evento', async () => {
  await conBase(async ({ repositorio }) => {
    const textos = [];
    const reader = {
      kind: 'REAL',
      async writeWristband(prepare) {
        const plan = await prepare(UID_NUEVA);
        textos.push(codificarRegistroPulsera(plan.record));
        return { uid: UID_NUEVA, written: true, value: plan.value };
      },
    };
    await vincularPulsera({ reader, repositorio, perfil: { userId: ANA, eventoId: EVENTO }, now: () => AHORA, newId });
    assert.deepEqual(textos, [`yourway:p1:${ANA}:${EVENTO}`]);
  });
});
