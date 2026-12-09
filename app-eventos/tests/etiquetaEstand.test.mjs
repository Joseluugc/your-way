import assert from 'node:assert/strict';
import test from 'node:test';
import { EtiquetaEstandRepository } from '../src/database/EtiquetaEstandRepository.ts';
import { DEMO_EVENTO, DEMO_NFC_TAGS, DEMO_STANDS, DEMO_USERS } from '../src/database/demoSeedData.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import {
  asignarEtiquetaEstand,
  calcularEstadoEtiqueta,
  describirAsignacion,
  describirEstadoEtiqueta,
  guardarEtiquetaEstandNuevo,
  leerEtiquetaEstandNuevo,
  quitarEtiquetaEstand,
} from '../src/domain/nfc/etiquetaEstand.ts';
import { NfcReadError } from '../src/domain/nfc/nfcReader.ts';
import { createSimulatedNfcReader } from '../src/nfc/SimulatedNfcReader.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 16 (US-16.1 y US-16.2): asignar, cambiar y quitar la pegatina de un estand sin red.

const EVENTO = DEMO_EVENTO.id;
const [TECH, AI_LAB] = DEMO_STANDS;
const AHORA = new Date('2026-12-07T12:00:00.000Z');
const tagDe = (predicado) => DEMO_NFC_TAGS.find(predicado);
const PEGATINA_TECH = tagDe((tag) => tag.stand_id === TECH.id);
const PEGATINA_AI = tagDe((tag) => tag.stand_id === AI_LAB.id);
const PULSERA = tagDe((tag) => tag.user_id === DEMO_USERS[0].id);
const PUNTO_SALA = tagDe((tag) => tag.type === 'ZONE_CHECKPOINT');
const NUEVA = '04E16000000001';

async function conBase(prueba) {
  const temp = createTempDatabase('your-way-etiqueta-estand-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = true;
  try {
    await initializeAppDatabase(temp.database);
  } finally {
    globalThis.__DEV__ = wasDev;
  }
  try {
    await prueba({ ...temp, repositorio: new EtiquetaEstandRepository(temp.database) });
  } finally {
    temp.cleanup();
  }
}

let ids = 0;
const deps = (reader, repositorio) => ({
  reader,
  repositorio,
  now: () => AHORA,
  newId: () => `e1600000-0000-4000-8000-${String((ids += 1)).padStart(12, '0')}`,
});

/** Asigna con el lector simulado eligiendo `uid` (o cancelando con `null`). */
async function asignarCon(repositorio, standId, uid) {
  const reader = createSimulatedNfcReader();
  const pendiente = asignarEtiquetaEstand(deps(reader, repositorio), { eventoId: EVENTO, standId });
  if (uid === null) await reader.cancel();
  else reader.choose(uid);
  return pendiente;
}

/** Lector falso que devuelve una lectura fija o lanza un error. */
const lectorFijo = (lectura) => ({
  kind: 'REAL',
  getAvailability: async () => 'READY',
  readTag: async () => {
    if (lectura instanceof Error) throw lectura;
    return { techTypes: [], ndefTexts: [], pulsera: { ok: false, error: 'NO_RECORD' }, ...lectura };
  },
  writeWristband: async () => {
    throw new Error('Asignar una pegatina nunca escribe en ella.');
  },
  cancel: async () => {},
  openSettings: async () => {},
});

const pegatinasDe = (sqlite, standId) =>
  sqlite
    .prepare(
      `SELECT id, uid, evento_id, deleted_at, sync_status FROM nfc_tags
       WHERE type = 'STAND_POINT' AND stand_id = ? ORDER BY created_at, rowid`,
    )
    .all(standId)
    .map((fila) => ({ ...fila }));

test('asigna una pegatina nueva a un estand sin etiqueta: pending, con el evento y sin escribir', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    await quitarEtiquetaEstand(repositorio, TECH.id, () => AHORA);
    const resultado = await asignarEtiquetaEstand(
      deps(lectorFijo({ uid: NUEVA, source: 'HARDWARE' }), repositorio),
      { eventoId: EVENTO, standId: TECH.id },
    );
    assert.deepEqual(resultado, { resultado: 'ASIGNADA', uid: NUEVA, cambiada: false });
    const activa = pegatinasDe(sqlite, TECH.id).filter((fila) => fila.deleted_at === null);
    assert.equal(activa.length, 1);
    assert.equal(activa[0].uid, NUEVA);
    assert.equal(activa[0].evento_id, EVENTO);
    assert.equal(activa[0].sync_status, 'pending');
  });
});

test('cambiar la pegatina libera la anterior (pending) y deja una sola activa', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    const resultado = await asignarCon(repositorio, TECH.id, NUEVA);
    assert.deepEqual(resultado, { resultado: 'ASIGNADA', uid: NUEVA, cambiada: true });
    const filas = pegatinasDe(sqlite, TECH.id);
    const anterior = filas.find((fila) => fila.id === PEGATINA_TECH.id);
    assert.equal(anterior.deleted_at, AHORA.toISOString());
    assert.equal(anterior.sync_status, 'pending');
    assert.deepEqual(
      filas.filter((fila) => fila.deleted_at === null).map((fila) => fila.uid),
      [NUEVA],
    );
  });
});

test('la pegatina que ya es la del estand no crea otra fila', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    const antes = pegatinasDe(sqlite, TECH.id);
    const resultado = await asignarCon(repositorio, TECH.id, PEGATINA_TECH.uid);
    assert.equal(resultado.resultado, 'YA_ASIGNADA');
    assert.deepEqual(pegatinasDe(sqlite, TECH.id), antes);
  });
});

test('rechaza la pulsera de una persona, la pegatina de otro estand y el punto de una sala', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    const antes = pegatinasDe(sqlite, TECH.id);
    assert.equal((await asignarCon(repositorio, TECH.id, PULSERA.uid)).resultado, 'PULSERA_DE_PERSONA');
    const deOtro = await asignarCon(repositorio, TECH.id, PEGATINA_AI.uid);
    assert.equal(deOtro.resultado, 'ETIQUETA_DE_OTRO_ESTAND');
    assert.equal(deOtro.standName, AI_LAB.name);
    assert.match(describirAsignacion(deOtro).mensaje, /AI & Data Lab/);
    assert.equal((await asignarCon(repositorio, TECH.id, PUNTO_SALA.uid)).resultado, 'ETIQUETA_DE_OTRA_SALA');
    assert.deepEqual(pegatinasDe(sqlite, TECH.id), antes);
  });
});

test('una lectura sacada de NDEF, sin UID válido, cancelada o fallida no guarda nada', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    const antes = pegatinasDe(sqlite, TECH.id);
    const asignar = (reader) => asignarEtiquetaEstand(deps(reader, repositorio), { eventoId: EVENTO, standId: TECH.id });
    assert.deepEqual(await asignar(lectorFijo({ uid: NUEVA, source: 'NDEF' })), { resultado: 'LECTURA_NO_VALIDA' });
    assert.deepEqual(await asignar(lectorFijo({ uid: 'XYZ', source: 'HARDWARE' })), { resultado: 'LECTURA_NO_VALIDA' });
    assert.deepEqual(
      await asignar(lectorFijo(new NfcReadError('UNREADABLE', 'sin UID'))),
      { resultado: 'LECTURA_NO_VALIDA' },
    );
    assert.deepEqual(
      await asignar(lectorFijo(new NfcReadError('UNSUPPORTED', 'sin NFC'))),
      { resultado: 'NFC_NO_DISPONIBLE' },
    );
    assert.deepEqual(
      await asignar(lectorFijo(new NfcReadError('TIMEOUT', 'tarde'))),
      { resultado: 'ERROR_LECTURA', motivo: 'TIMEOUT' },
    );
    assert.deepEqual(await asignarCon(repositorio, TECH.id, null), { resultado: 'CANCELADA' });
    assert.deepEqual(pegatinasDe(sqlite, TECH.id), antes);
  });
});

test('la pegatina nueva del simulador se asigna', async () => {
  await conBase(async ({ repositorio }) => {
    const reader = createSimulatedNfcReader({ newUid: () => '04E16000000099' });
    const pendiente = asignarEtiquetaEstand(deps(reader, repositorio), { eventoId: EVENTO, standId: TECH.id });
    reader.chooseNewWristband();
    assert.deepEqual(await pendiente, { resultado: 'ASIGNADA', uid: '04E16000000099', cambiada: true });
  });
});

test('quitar libera la pegatina como pending; sin pegatina devuelve false', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    assert.equal(await quitarEtiquetaEstand(repositorio, TECH.id, () => AHORA), true);
    const [fila] = pegatinasDe(sqlite, TECH.id);
    assert.equal(fila.deleted_at, AHORA.toISOString());
    assert.equal(fila.sync_status, 'pending');
    assert.equal(await quitarEtiquetaEstand(repositorio, TECH.id, () => AHORA), false);
    const estado = calcularEstadoEtiqueta(
      await repositorio.etiquetaActiva(TECH.id),
      await repositorio.ultimaEtiqueta(TECH.id),
    );
    assert.deepEqual(estado, { estado: 'SIN_ETIQUETA' });
  });
});

test('SQLite no admite dos pegatinas activas en el mismo estand', async () => {
  await conBase(async ({ sqlite }) => {
    assert.throws(() =>
      sqlite
        .prepare(
          `INSERT INTO nfc_tags (id, uid, type, stand_id, evento_id) VALUES ('x', '04E16000000077', 'STAND_POINT', ?, ?)`,
        )
        .run(TECH.id, EVENTO),
    );
  });
});

test('estado de la pegatina: sin etiqueta, pendiente, asignada y rechazada', () => {
  const base = { id: 'a', uid: '04E16000001234', standId: 's', eventoId: 'e', createdAt: '', deletedAt: null, rechazo: null };
  assert.deepEqual(calcularEstadoEtiqueta(null, null), { estado: 'SIN_ETIQUETA' });
  assert.equal(calcularEstadoEtiqueta({ ...base, syncStatus: 'pending' }, null).estado, 'PENDIENTE');
  assert.equal(calcularEstadoEtiqueta({ ...base, syncStatus: 'synced' }, null).estado, 'ASIGNADA');
  const rechazada = calcularEstadoEtiqueta(null, {
    ...base,
    syncStatus: 'synced',
    deletedAt: 't',
    rechazo: 'ESTAND_CON_OTRA_ETIQUETA',
  });
  assert.deepEqual(rechazada, { estado: 'RECHAZADA', uid: base.uid, motivo: 'ESTAND_CON_OTRA_ETIQUETA' });
  assert.match(describirEstadoEtiqueta(rechazada).titulo, /1234/);
  assert.match(describirEstadoEtiqueta(rechazada).detalle, /Otro móvil/);
});

test('cada resultado tiene texto, vibración y anuncio; solo asignar es éxito', () => {
  const resultados = [
    { resultado: 'ASIGNADA', uid: NUEVA, cambiada: true },
    { resultado: 'LEIDA', uid: NUEVA },
    { resultado: 'YA_ASIGNADA', uid: NUEVA },
    { resultado: 'PULSERA_DE_PERSONA', uid: NUEVA },
    { resultado: 'ETIQUETA_DE_OTRO_ESTAND', uid: NUEVA, standName: null },
    { resultado: 'ETIQUETA_EN_USO', uid: NUEVA },
    { resultado: 'LECTURA_NO_VALIDA' },
    { resultado: 'NFC_NO_DISPONIBLE' },
    { resultado: 'CANCELADA' },
    { resultado: 'ERROR_LECTURA', motivo: 'FAILED' },
  ];
  for (const resultado of resultados) {
    const vista = describirAsignacion(resultado);
    assert.ok(vista.titulo && vista.mensaje && vista.icono, resultado.resultado);
    assert.equal(vista.anuncio, `${vista.titulo}. ${vista.mensaje}`);
    assert.equal(vista.exito, ['ASIGNADA', 'LEIDA', 'YA_ASIGNADA'].includes(resultado.resultado));
  }
  assert.match(describirAsignacion(resultados[0]).mensaje, /anterior ha dejado de funcionar/);
  assert.equal(describirAsignacion(resultados[0]).haptic, 'success');
});

// Estand nuevo: la pegatina se lee en el formulario y se asigna al guardar el estand.

const insertarEstand = (sqlite, id) =>
  sqlite
    .prepare(
      `INSERT INTO stands (id, name, map_x, map_y, evento_id, sync_status)
       VALUES (?, 'Estand nuevo', 10, 10, ?, 'PENDING')`,
    )
    .run(id, EVENTO);

test('estand nuevo: leer una pegatina libre no guarda nada; las ocupadas se rechazan', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    const antes = sqlite.prepare('SELECT COUNT(*) AS n FROM nfc_tags').get().n;
    const leer = (uid, source = 'HARDWARE') =>
      leerEtiquetaEstandNuevo({ reader: lectorFijo({ uid, source }), repositorio }, EVENTO);
    assert.deepEqual(await leer(NUEVA), { resultado: 'LEIDA', uid: NUEVA });
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM nfc_tags').get().n, antes);
    assert.equal((await leer(PEGATINA_TECH.uid)).resultado, 'ETIQUETA_DE_OTRO_ESTAND');
    assert.equal((await leer(PULSERA.uid)).resultado, 'PULSERA_DE_PERSONA');
    assert.equal((await leer(PUNTO_SALA.uid)).resultado, 'ETIQUETA_DE_OTRA_SALA');
    assert.equal((await leer(NUEVA, 'NDEF')).resultado, 'LECTURA_NO_VALIDA');
  });
});

test('estand nuevo: al guardarlo se asigna la pegatina leída como pending', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    const standId = 'e1600000-0000-4000-8000-0000000000aa';
    insertarEstand(sqlite, standId);
    const resultado = await guardarEtiquetaEstandNuevo(
      { repositorio, now: () => AHORA, newId: deps(null, repositorio).newId },
      { eventoId: EVENTO, standId },
      NUEVA,
    );
    assert.deepEqual(resultado, { resultado: 'ASIGNADA', uid: NUEVA, cambiada: false });
    const filas = pegatinasDe(sqlite, standId);
    assert.equal(filas.length, 1);
    assert.equal(filas[0].uid, NUEVA);
    assert.equal(filas[0].sync_status, 'pending');
  });
});

test('estand nuevo: si la pegatina se asignó a otro estand mientras tanto, no se guarda', async () => {
  await conBase(async ({ sqlite, repositorio }) => {
    const standId = 'e1600000-0000-4000-8000-0000000000ab';
    insertarEstand(sqlite, standId);
    const resultado = await guardarEtiquetaEstandNuevo(
      { repositorio, now: () => AHORA, newId: deps(null, repositorio).newId },
      { eventoId: EVENTO, standId },
      PEGATINA_TECH.uid,
    );
    assert.equal(resultado.resultado, 'ETIQUETA_DE_OTRO_ESTAND');
    assert.deepEqual(pegatinasDe(sqlite, standId), []);
  });
});
