import assert from 'node:assert/strict';
import test from 'node:test';
import { NfcTagRepository } from '../src/database/NfcTagRepository.ts';
import { RetoRepository } from '../src/database/RetoRepository.ts';
import { StampRepository } from '../src/database/StampRepository.ts';
import { DEMO_EVENTO, DEMO_NFC_TAGS, DEMO_STANDS, DEMO_USERS } from '../src/database/demoSeedData.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { describeStampScan, processStampScan } from '../src/domain/nfc/stampScan.ts';
import { condicionReto } from '../src/domain/retos/condicion.ts';
import { createSimulatedNfcReader } from '../src/nfc/SimulatedNfcReader.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

const PLAYER = { userId: DEMO_USERS[0].id, eventoId: DEMO_EVENTO.id };
const STAND = DEMO_STANDS[0];
const STAND_TAG = DEMO_NFC_TAGS.find((tag) => tag.stand_id === STAND.id).uid;
const RETO = {
  id: '6f1c2b8e-1d2a-4c3b-9e4f-5a6b7c8d9e01',
  standId: STAND.id,
  tipo: 'CUESTIONARIO',
  preguntas: [
    { enunciado: '¿2 + 2?', opciones: ['3', '4'], correcta: 1 },
    { enunciado: '¿Color del cielo?', opciones: ['Azul', 'Verde', 'Rojo'], correcta: 0 },
  ],
  aciertosMinimos: 2,
  segundosPorPregunta: null,
};

/** Base con el seed, sin sellos del asistente y con `RETO` en el estand. */
async function prepararBase({ conReto = true } = {}) {
  const temp = createTempDatabase('your-way-retos-escaneo-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = true;
  try {
    await initializeAppDatabase(temp.database);
  } finally {
    globalThis.__DEV__ = wasDev;
  }
  temp.sqlite.prepare('DELETE FROM user_stamps WHERE user_id = ?').run(PLAYER.userId);
  const retos = new RetoRepository(temp.database);
  if (conReto) await retos.guardarReto(RETO, PLAYER.eventoId, null);
  return { ...temp, retos };
}

async function escanear(database) {
  const reader = createSimulatedNfcReader();
  const deps = {
    reader,
    tags: new NfcTagRepository(database),
    stamps: new StampRepository(database),
    retos: new RetoRepository(database),
  };
  const pendiente = processStampScan(deps, PLAYER);
  reader.choose(STAND_TAG);
  return pendiente;
}

async function gastarIntento(retos, resultado) {
  const id = await retos.iniciarIntento({ retoId: RETO.id, standId: STAND.id, eventoId: PLAYER.eventoId, userId: PLAYER.userId });
  if (resultado !== 'EN_CURSO') {
    await retos.cerrarIntento(id, { resultado, aciertos: resultado === 'ABANDONADO' ? null : 0, puntuacion: null });
  }
}

const sellos = (sqlite) =>
  sqlite.prepare('SELECT COUNT(*) AS n FROM user_stamps WHERE user_id = ? AND stand_id = ?').get(PLAYER.userId, STAND.id).n;

/** Ejecuta `cuerpo` con una base preparada y la borra al acabar (también bajo Jest). */
async function conBase(opciones, cuerpo) {
  const base = await prepararBase(opciones);
  try {
    await cuerpo(base);
  } finally {
    base.cleanup();
  }
}

test('[US-13.3] un estand con reto no se sella al escanearlo: pide el reto con 3 intentos', async () => {
  await conBase({}, async ({ database, sqlite }) => {
    const resultado = await escanear(database);
    assert.equal(resultado.kind, 'CHALLENGE_REQUIRED');
    assert.deepEqual(resultado.stand, { id: STAND.id, name: STAND.name });
    assert.equal(resultado.reto.id, RETO.id);
    assert.equal(resultado.intentosRestantes, 3);
    assert.equal(sellos(sqlite), 0);

    const vista = describeStampScan(resultado);
    assert.equal(vista.title, 'Supera el reto del estand');
    assert.match(vista.message, /Intento 1 de 3\.$/);
    assert.match(vista.message, /Cuestionario de 2 preguntas: acierta al menos 2\./);
  });
});

test('[US-13.3] un estand sin reto (o con el reto quitado) se sella como antes', async () => {
  await conBase({ conReto: false }, async ({ database }) => {
    assert.equal((await escanear(database)).kind, 'NEW_STAMP');
  });
  await conBase({}, async ({ database, retos }) => {
    await gastarIntento(retos, 'FALLADO');
    await retos.quitarReto(RETO.id);
    assert.equal((await escanear(database)).kind, 'NEW_STAMP');
  });
});

test('[US-13.4] cada intento gastado (también a medias) descuenta; con 3 se agota', async () => {
  await conBase({}, async ({ database, sqlite, retos }) => {
    await gastarIntento(retos, 'FALLADO');
    let resultado = await escanear(database);
    assert.equal(resultado.intentosRestantes, 2);
    assert.match(describeStampScan(resultado).message, /Intento 2 de 3\.$/);

    await gastarIntento(retos, 'EN_CURSO');
    resultado = await escanear(database);
    assert.equal(resultado.intentosRestantes, 1);

    await gastarIntento(retos, 'ABANDONADO');
    resultado = await escanear(database);
    assert.deepEqual(resultado, { kind: 'CHALLENGE_EXHAUSTED', stand: { id: STAND.id, name: STAND.name } });
    const vista = describeStampScan(resultado);
    assert.equal(vista.tone, 'warning');
    assert.match(vista.message, /^Has agotado los 3 intentos de este reto\./);
    assert.equal(sellos(sqlite), 0);
  });
});

test('[US-13.4] editar o cambiar el tipo del reto no reinicia los intentos', async () => {
  await conBase({}, async ({ database, retos }) => {
    await gastarIntento(retos, 'FALLADO');
    await retos.guardarReto(
      { id: RETO.id, standId: STAND.id, tipo: 'MINIJUEGO', minijuegoId: 'caida', puntuacionMinima: 10, limiteSegundos: null },
      PLAYER.eventoId,
      null,
    );
    assert.equal((await escanear(database)).intentosRestantes, 2);
  });
});

test('[US-13.3] un estand ya sellado muestra «Ya tenías este sello» y no abre el reto', async () => {
  await conBase({ conReto: false }, async ({ database, retos }) => {
    assert.equal((await escanear(database)).kind, 'NEW_STAMP');
    await retos.guardarReto(RETO, PLAYER.eventoId, null);
    assert.equal((await escanear(database)).kind, 'ALREADY_STAMPED');
  });
});

test('[US-13.3] texto de la condición del reto', () => {
  assert.equal(condicionReto(RETO), 'Cuestionario de 2 preguntas: acierta al menos 2.');
  assert.equal(
    condicionReto({ ...RETO, preguntas: [RETO.preguntas[0]], aciertosMinimos: 1, segundosPorPregunta: 15 }),
    'Cuestionario de 1 pregunta: acierta al menos 1. Tienes 15 s por pregunta.',
  );
  const minijuego = { id: 'r', standId: 's', tipo: 'MINIJUEGO', minijuegoId: 'serpentina', puntuacionMinima: 1, limiteSegundos: null };
  assert.equal(condicionReto(minijuego), 'Minijuego Serpentina: consigue al menos 1 punto.');
  assert.equal(
    condicionReto({ ...minijuego, puntuacionMinima: 50, limiteSegundos: 60 }),
    'Minijuego Serpentina: consigue al menos 50 puntos en 60 s.',
  );
});

test('[US-13.3] completarReto cierra el intento como SUPERADO y sella a la vez, sin XP', async () => {
  await conBase({}, async ({ database, sqlite, retos }) => {
    const intentoId = await retos.iniciarIntento({ retoId: RETO.id, standId: STAND.id, eventoId: PLAYER.eventoId, userId: PLAYER.userId });
    const resultado = await new StampRepository(database).completarReto({ ...PLAYER, standId: STAND.id, intentoId, aciertos: 2 });

    assert.equal(resultado.kind, 'NEW_STAMP');
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM xp_transactions').get().n, 0);
    const fila = sqlite.prepare('SELECT resultado, aciertos, puntuacion, en_curso, synced FROM reto_intentos WHERE id = ?').get(intentoId);
    assert.deepEqual({ ...fila }, { resultado: 'SUPERADO', aciertos: 2, puntuacion: null, en_curso: 0, synced: 0 });
    assert.equal(sellos(sqlite), 1);
    // Reescanear: ya sellado, sin abrir el reto.
    assert.equal((await escanear(database)).kind, 'ALREADY_STAMPED');
  });
});

test('[US-13.4] un intento ya cerrado (p. ej. al reabrir la app) no da el sello', async () => {
  await conBase({}, async ({ database, sqlite, retos }) => {
    const intentoId = await retos.iniciarIntento({ retoId: RETO.id, standId: STAND.id, eventoId: PLAYER.eventoId, userId: PLAYER.userId });
    assert.equal(await retos.cerrarIntentosEnCurso(), 1);

    await assert.rejects(
      new StampRepository(database).completarReto({ ...PLAYER, standId: STAND.id, intentoId, puntuacion: 99 }),
      (error) => error.name === 'IntentoNoEnCursoError',
    );
    assert.equal(sellos(sqlite), 0);
    const fila = sqlite.prepare('SELECT resultado, en_curso FROM reto_intentos WHERE id = ?').get(intentoId);
    assert.deepEqual({ ...fila }, { resultado: 'ABANDONADO', en_curso: 0 });
    assert.equal((await escanear(database)).intentosRestantes, 2);
  });
});

test('[US-13.3] si sellar falla, el intento no queda SUPERADO (transacción única)', async () => {
  await conBase({}, async ({ database, sqlite, retos }) => {
    const intentoId = await retos.iniciarIntento({ retoId: RETO.id, standId: STAND.id, eventoId: PLAYER.eventoId, userId: PLAYER.userId });
    // Fuerza un fallo tras insertar el sello: la tabla de logros desaparece.
    sqlite.exec('DROP TABLE event_achievements');

    await assert.rejects(new StampRepository(database).completarReto({ ...PLAYER, standId: STAND.id, intentoId }));
    const fila = sqlite.prepare('SELECT resultado, en_curso FROM reto_intentos WHERE id = ?').get(intentoId);
    assert.deepEqual({ ...fila }, { resultado: 'ABANDONADO', en_curso: 1 });
    assert.equal(sellos(sqlite), 0);
  });
});
