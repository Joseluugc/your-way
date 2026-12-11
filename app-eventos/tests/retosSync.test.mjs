import assert from 'node:assert/strict';
import test from 'node:test';
import { MapRepository } from '../src/database/MapRepository.ts';
import { RetoRepository } from '../src/database/RetoRepository.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { MAP_SEED_EVENT_IDS } from '../src/domain/map/mapMockData.ts';
import { syncMapAndOccupancy } from '../src/domain/map/syncMapAndOccupancy.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 13: los retos de los stands se sincronizan con el mapa (PENDING/SYNCED).

const EVENTO = MAP_SEED_EVENT_IDS[0];
const STAND_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const STAND_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const CARLOS = 'd1000000-0000-4000-8000-000000000010';
const RETO_1 = 'e1300000-0000-4000-8000-000000000001';
const RETO_2 = 'e1300000-0000-4000-8000-000000000002';
const RETO_3 = 'e1300000-0000-4000-8000-000000000003';

const minijuego = (id, standId, puntuacionMinima = 50) => ({
  id,
  standId,
  tipo: 'MINIJUEGO',
  minijuegoId: 'serpentina',
  puntuacionMinima,
  limiteSegundos: null,
});

const remoto = (reto, extra = {}) => ({
  reto,
  eventoId: EVENTO,
  creadoPor: CARLOS,
  createdAt: '2026-12-04T08:00:00.000Z',
  updatedAt: '2026-12-04T08:00:00.000Z',
  deletedAt: null,
  ...extra,
});

/** Fuente remota en memoria: guarda lo subido y devuelve `standRetos` en el snapshot. */
class FuenteRemota {
  constructor(standRetos) {
    this.standRetos = standRetos;
    this.subidos = [];
  }

  async fetchSnapshot() {
    return {
      stands: [],
      zones: [],
      access_logs: [],
      users: [],
      ...(this.standRetos === undefined ? {} : { stand_retos: this.standRetos }),
    };
  }

  async upsertStands() {}

  async upsertZones() {}

  async upsertRetos(retos) {
    this.subidos.push(...retos);
  }
}

async function conBd(cuerpo) {
  const temp = createTempDatabase('your-way-retos-sync-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = false;
  try {
    await initializeAppDatabase(temp.database);
    const insertar = temp.sqlite.prepare(
      `INSERT INTO stands (id, name, map_x, map_y, evento_id, sync_status)
       VALUES (?, ?, 10, 10, ?, 'SYNCED')`,
    );
    insertar.run(STAND_A, 'Stand A', EVENTO);
    insertar.run(STAND_B, 'Stand B', EVENTO);
    await cuerpo({
      sqlite: temp.sqlite,
      mapa: new MapRepository(temp.database),
      retos: new RetoRepository(temp.database),
    });
  } finally {
    globalThis.__DEV__ = wasDev;
    temp.cleanup();
  }
}

const estado = (sqlite, id) =>
  ({ ...sqlite.prepare('SELECT sync_status, deleted_at, puntuacion_minima FROM stand_retos WHERE id = ?').get(id) });

test('[US-13.2] sube los retos PENDING (también los quitados) y los marca SYNCED', async () => {
  await conBd(async ({ sqlite, mapa, retos }) => {
    await retos.guardarReto(minijuego(RETO_1, STAND_A), EVENTO, CARLOS);
    await retos.guardarReto(minijuego(RETO_2, STAND_B), EVENTO, CARLOS);
    await retos.quitarReto(RETO_2);
    const fuente = new FuenteRemota([]);

    await syncMapAndOccupancy(mapa, fuente, true, undefined, EVENTO);

    assert.deepEqual(fuente.subidos.map((r) => r.reto.id).sort(), [RETO_1, RETO_2]);
    assert.ok(fuente.subidos.find((r) => r.reto.id === RETO_2).deletedAt);
    assert.equal(estado(sqlite, RETO_1).sync_status, 'SYNCED');
    assert.equal(estado(sqlite, RETO_2).sync_status, 'SYNCED');
  });
});

test('[US-13.2] sin conexión no sube nada y los retos siguen PENDING', async () => {
  await conBd(async ({ sqlite, mapa, retos }) => {
    await retos.guardarReto(minijuego(RETO_1, STAND_A), EVENTO, CARLOS);
    const fuente = new FuenteRemota([]);

    await syncMapAndOccupancy(mapa, fuente, false, undefined, EVENTO);

    assert.equal(fuente.subidos.length, 0);
    assert.equal(estado(sqlite, RETO_1).sync_status, 'PENDING');
  });
});

test('[US-13.2] un cambio durante la subida deja el reto PENDING', async () => {
  await conBd(async ({ sqlite, mapa, retos }) => {
    await retos.guardarReto(minijuego(RETO_1, STAND_A), EVENTO, CARLOS);
    const fuente = new FuenteRemota([]);
    fuente.upsertRetos = async (subidos) => {
      fuente.subidos.push(...subidos);
      sqlite
        .prepare(`UPDATE stand_retos SET puntuacion_minima = 70, updated_at = '2099-01-01T00:00:00.000Z' WHERE id = ?`)
        .run(RETO_1);
    };

    await syncMapAndOccupancy(mapa, fuente, true, undefined, EVENTO);

    assert.equal(estado(sqlite, RETO_1).sync_status, 'PENDING');
  });
});

test('[US-13.2] baja los retos remotos sin pisar los PENDING locales', async () => {
  await conBd(async ({ sqlite, mapa, retos }) => {
    await retos.guardarReto(minijuego(RETO_1, STAND_A, 50), EVENTO, CARLOS);
    const fuente = new FuenteRemota([
      remoto(minijuego(RETO_1, STAND_A, 999)),
      remoto(minijuego(RETO_2, STAND_B, 30)),
    ]);
    // El remoto no confirma la subida: la fila local sigue PENDING durante la bajada.
    fuente.upsertRetos = async () => {};
    mapa.markRetoSynced = async () => {};

    await syncMapAndOccupancy(mapa, fuente, true, undefined, EVENTO);

    assert.equal(estado(sqlite, RETO_1).puntuacion_minima, 50);
    assert.deepEqual(estado(sqlite, RETO_2), { sync_status: 'SYNCED', deleted_at: null, puntuacion_minima: 30 });
    assert.deepEqual((await retos.getRetosDeStand(STAND_B)).map((reto) => reto.puntuacionMinima), [30]);
  });
});

test('[US-13.4] un reto quitado en remoto se aplica antes que el nuevo del mismo stand', async () => {
  await conBd(async ({ sqlite, mapa }) => {
    await syncMapAndOccupancy(mapa, new FuenteRemota([remoto(minijuego(RETO_1, STAND_A))]), true, undefined, EVENTO);

    // El reto nuevo llega antes en la lista que la baja del anterior.
    const fuente = new FuenteRemota([
      remoto(minijuego(RETO_3, STAND_A, 20)),
      remoto(minijuego(RETO_1, STAND_A), { deletedAt: '2026-12-04T09:00:00.000Z', updatedAt: '2026-12-04T09:00:00.000Z' }),
    ]);
    await syncMapAndOccupancy(mapa, fuente, true, undefined, EVENTO);

    assert.ok(estado(sqlite, RETO_1).deleted_at);
    assert.equal(estado(sqlite, RETO_3).deleted_at, null);
  });
});

test('[US-13.2] si el servidor no tiene stand_retos, los retos locales no se tocan', async () => {
  await conBd(async ({ sqlite, mapa }) => {
    await syncMapAndOccupancy(mapa, new FuenteRemota([remoto(minijuego(RETO_1, STAND_A))]), true, undefined, EVENTO);

    await syncMapAndOccupancy(mapa, new FuenteRemota(undefined), true, undefined, EVENTO);

    assert.deepEqual(estado(sqlite, RETO_1), { sync_status: 'SYNCED', deleted_at: null, puntuacion_minima: 50 });
  });
});

test('[US-17.1] baja un quiz y un juego del mismo estand; un segundo juego se omite', async () => {
  await conBd(async ({ sqlite, mapa, retos }) => {
    const quiz = {
      id: RETO_2,
      standId: STAND_A,
      tipo: 'CUESTIONARIO',
      preguntas: [{ enunciado: '¿Sí?', opciones: ['Sí', 'No'], correcta: 0 }],
      aciertosMinimos: 1,
      segundosPorPregunta: null,
    };
    const fuente = new FuenteRemota([
      remoto(minijuego(RETO_1, STAND_A)),
      remoto(quiz),
      remoto(minijuego(RETO_3, STAND_A, 20)),
    ]);
    await syncMapAndOccupancy(mapa, fuente, true, undefined, EVENTO);

    assert.deepEqual((await retos.getRetosDeStand(STAND_A)).map((reto) => reto.id).sort(), [RETO_1, RETO_2]);
    assert.deepEqual(estado(sqlite, RETO_3), {});
  });
});
