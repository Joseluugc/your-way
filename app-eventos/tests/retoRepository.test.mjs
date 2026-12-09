import assert from 'node:assert/strict';
import test from 'node:test';
import { RetoRepository, RetoRepositoryError } from '../src/database/RetoRepository.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { RetoError } from '../src/domain/retos/reto.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

const EVENTO = '00000000-0000-4000-8000-000000000001';
const STAND = 'd3000000-0000-4000-8000-000000000001';
const OTRO_STAND = 'd3000000-0000-4000-8000-000000000002';
const ANA = 'd1000000-0000-4000-8000-000000000001';
const CARLOS = 'd1000000-0000-4000-8000-000000000010';
const RETO = 'e1300000-0000-4000-8000-000000000001';

const cuestionario = (extra = {}) => ({
  id: RETO,
  standId: STAND,
  tipo: 'CUESTIONARIO',
  preguntas: [{ enunciado: '  ¿Qué vende el stand?  ', opciones: [' Robots ', 'Libros'], correcta: 0 }],
  aciertosMinimos: 1,
  segundosPorPregunta: 30,
  ...extra,
});

const minijuego = (extra = {}) => ({
  id: RETO,
  standId: STAND,
  tipo: 'MINIJUEGO',
  minijuegoId: 'serpentina',
  puntuacionMinima: 50,
  limiteSegundos: null,
  ...extra,
});

function relojFijo(iso) {
  return { now: () => new Date(iso) };
}

function idsSecuenciales() {
  let n = 0;
  return { uuid: () => `e1300000-0000-4000-8000-${String(++n).padStart(12, '0')}` };
}

async function preparar() {
  const temp = createTempDatabase('your-way-retos-');
  // Sin datos de desarrollo: solo el esquema y el seed base del mapa.
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = false;
  try {
    await initializeAppDatabase(temp.database);
  } finally {
    globalThis.__DEV__ = wasDev;
  }
  const repo = new RetoRepository(temp.database, relojFijo('2026-12-04T10:00:00.000Z'), idsSecuenciales());
  return { ...temp, repo };
}

/** Test con una BD temporal recién migrada; la borra al terminar (también en Jest). */
function probar(nombre, cuerpo) {
  test(nombre, async () => {
    const contexto = await preparar();
    try {
      await cuerpo(contexto);
    } finally {
      contexto.cleanup();
    }
  });
}

probar('la migración deja la BD en user_version >= 18 con stand_retos y reto_intentos [US-13.2]', async ({ sqlite }) => {
  assert.ok(sqlite.prepare('PRAGMA user_version').get().user_version >= 18);
  const tablas = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('stand_retos', 'reto_intentos')")
    .all()
    .map((fila) => fila.name)
    .sort();
  assert.deepEqual(tablas, ['reto_intentos', 'stand_retos']);
});

probar('guarda un cuestionario recortado y PENDING, y lo vuelve a leer [US-13.2]', async ({ sqlite, repo }) => {
  await repo.guardarReto(cuestionario(), EVENTO, CARLOS);

  const [reto, ...resto] = await repo.getRetosDeStand(STAND);
  assert.deepEqual(resto, []);
  assert.deepEqual(reto, {
    id: RETO,
    standId: STAND,
    tipo: 'CUESTIONARIO',
    preguntas: [{ enunciado: '¿Qué vende el stand?', opciones: ['Robots', 'Libros'], correcta: 0 }],
    aciertosMinimos: 1,
    segundosPorPregunta: 30,
  });
  const fila = sqlite.prepare('SELECT * FROM stand_retos WHERE id = ?').get(RETO);
  assert.equal(fila.sync_status, 'PENDING');
  assert.equal(fila.evento_id, EVENTO);
  assert.equal(fila.creado_por, CARLOS);
  assert.equal(fila.minijuego_id, null);
});

probar('editar cambia el tipo del reto sin cambiar el autor ni la fecha de creación [US-13.2]', async ({ sqlite, database, repo }) => {
  await repo.guardarReto(cuestionario(), EVENTO, CARLOS);
  const otroRepo = new RetoRepository(database, relojFijo('2026-12-04T11:00:00.000Z'));
  await otroRepo.guardarReto(minijuego({ limiteSegundos: 60 }), EVENTO, ANA);

  assert.deepEqual(await repo.getRetosDeStand(STAND), [minijuego({ limiteSegundos: 60 })]);
  const fila = sqlite.prepare('SELECT * FROM stand_retos WHERE id = ?').get(RETO);
  assert.equal(fila.preguntas_json, null);
  assert.equal(fila.creado_por, CARLOS);
  assert.equal(fila.created_at, '2026-12-04T10:00:00.000Z');
  assert.equal(fila.updated_at, '2026-12-04T11:00:00.000Z');
});

probar('no guarda un reto inválido [US-13.2]', async ({ sqlite, repo }) => {
  await assert.rejects(
    repo.guardarReto(minijuego({ minijuegoId: 'tetris' }), EVENTO, CARLOS),
    (error) => error instanceof RetoError && error.code === 'MINIJUEGO_DESCONOCIDO',
  );
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM stand_retos').get().n, 0);
});

probar('[US-17.1] un stand tiene como mucho un reto activo de cada tipo: un quiz y un juego', async ({ repo }) => {
  await repo.guardarReto(cuestionario(), EVENTO, CARLOS);
  await repo.guardarReto(minijuego({ id: 'e1300000-0000-4000-8000-000000000099' }), EVENTO, CARLOS);
  assert.deepEqual((await repo.getRetosDeStand(STAND)).map((reto) => reto.tipo), ['CUESTIONARIO', 'MINIJUEGO']);

  await assert.rejects(
    repo.guardarReto(cuestionario({ id: 'e1300000-0000-4000-8000-000000000098' }), EVENTO, CARLOS),
    (error) => error instanceof RetoRepositoryError && error.code === 'STAND_CON_OTRO_RETO',
  );
  await repo.guardarReto(cuestionario({ id: 'e1300000-0000-4000-8000-000000000097', standId: OTRO_STAND }), EVENTO, CARLOS);
  assert.equal((await repo.getRetosDeEvento(EVENTO)).length, 3);
});

probar('quitar el reto lo borra lógicamente y permite crear otro [US-13.4]', async ({ sqlite, repo }) => {
  await repo.guardarReto(cuestionario(), EVENTO, CARLOS);
  await repo.quitarReto(RETO);

  assert.deepEqual(await repo.getRetosDeStand(STAND), []);
  const fila = sqlite.prepare('SELECT deleted_at, sync_status FROM stand_retos WHERE id = ?').get(RETO);
  assert.equal(fila.deleted_at, '2026-12-04T10:00:00.000Z');
  assert.equal(fila.sync_status, 'PENDING');
  await assert.rejects(repo.quitarReto(RETO), RetoRepositoryError);

  await repo.guardarReto(cuestionario({ id: 'e1300000-0000-4000-8000-000000000098' }), EVENTO, CARLOS);
  assert.deepEqual((await repo.getRetosDeStand(STAND)).map((reto) => reto.id), ['e1300000-0000-4000-8000-000000000098']);
});

probar('una fila corrupta no se devuelve [US-13.3]', async ({ sqlite, repo }) => {
  await repo.guardarReto(cuestionario(), EVENTO, CARLOS);
  sqlite.prepare(`UPDATE stand_retos SET preguntas_json = '[{"enunciado": 3}]' WHERE id = ?`).run(RETO);
  assert.deepEqual(await repo.getRetosDeStand(STAND), []);
  assert.deepEqual(await repo.getRetosDeEvento(EVENTO), []);
});

probar('un intento nace ABANDONADO y en curso, y se cierra una sola vez [US-13.4]', async ({ sqlite, repo }) => {
  await repo.guardarReto(cuestionario(), EVENTO, CARLOS);
  const inicio = { retoId: RETO, standId: STAND, eventoId: EVENTO, userId: ANA };

  const id = await repo.iniciarIntento(inicio);
  assert.deepEqual(await repo.getIntentosDelStand(ANA, STAND), [{ tipo: 'CUESTIONARIO', resultado: 'ABANDONADO' }]);
  let fila = sqlite.prepare('SELECT * FROM reto_intentos WHERE id = ?').get(id);
  assert.equal(fila.en_curso, 1);
  assert.equal(fila.synced, 0);

  assert.equal(await repo.cerrarIntento(id, { resultado: 'FALLADO', aciertos: 0 }), true);
  assert.equal(await repo.cerrarIntento(id, { resultado: 'SUPERADO', aciertos: 1 }), false);
  fila = sqlite.prepare('SELECT * FROM reto_intentos WHERE id = ?').get(id);
  assert.equal(fila.resultado, 'FALLADO');
  assert.equal(fila.aciertos, 0);
  assert.equal(fila.en_curso, 0);
});

probar('[US-17.2] los intentos se leen por persona y stand con el tipo de su reto, también si se quitó', async ({ repo }) => {
  const JUEGO = 'e1300000-0000-4000-8000-000000000099';
  await repo.guardarReto(cuestionario(), EVENTO, CARLOS);
  await repo.guardarReto(minijuego({ id: JUEGO }), EVENTO, CARLOS);
  const primero = await repo.iniciarIntento({ retoId: JUEGO, standId: STAND, eventoId: EVENTO, userId: ANA });
  await repo.cerrarIntento(primero, { resultado: 'FALLADO', puntuacion: 10 });
  const segundo = await repo.iniciarIntento({ retoId: RETO, standId: STAND, eventoId: EVENTO, userId: ANA });
  await repo.cerrarIntento(segundo, { resultado: 'SUPERADO', aciertos: 1 });
  await repo.iniciarIntento({ retoId: RETO, standId: STAND, eventoId: EVENTO, userId: CARLOS });
  await repo.quitarReto(JUEGO);

  assert.deepEqual(await repo.getIntentosDelStand(ANA, STAND), [
    { tipo: 'MINIJUEGO', resultado: 'FALLADO' },
    { tipo: 'CUESTIONARIO', resultado: 'SUPERADO' },
  ]);
  assert.deepEqual(await repo.getIntentosDelStand(ANA, OTRO_STAND), []);
});

probar('al abrir la app, los intentos a medias quedan ABANDONADO [US-13.4]', async ({ sqlite, repo }) => {
  await repo.guardarReto(cuestionario(), EVENTO, CARLOS);
  const a = await repo.iniciarIntento({ retoId: RETO, standId: STAND, eventoId: EVENTO, userId: ANA });
  const b = await repo.iniciarIntento({ retoId: RETO, standId: STAND, eventoId: EVENTO, userId: ANA });
  await repo.cerrarIntento(b, { resultado: 'FALLADO', aciertos: 0 });

  assert.equal(await repo.cerrarIntentosEnCurso(), 1);
  const fila = sqlite.prepare('SELECT resultado, en_curso FROM reto_intentos WHERE id = ?').get(a);
  assert.deepEqual({ ...fila }, { resultado: 'ABANDONADO', en_curso: 0 });
  assert.equal(await repo.cerrarIntento(a, { resultado: 'SUPERADO', aciertos: 1 }), false);
  assert.equal(await repo.cerrarIntentosEnCurso(), 0);
});
