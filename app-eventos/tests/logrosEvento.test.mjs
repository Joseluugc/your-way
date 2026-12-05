import assert from 'node:assert/strict';
import test from 'node:test';
import { LogroEventoRepository } from '../src/database/LogroEventoRepository.ts';
import { MapRepository } from '../src/database/MapRepository.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import {
  LIMITES_LOGRO,
  LogroError,
  calcularCambiosLogros,
  logrosDeOrigen,
  normalizarLogro,
  validarLogro,
} from '../src/domain/gamification/logrosEvento.ts';
import { MAP_SEED_EVENT_IDS } from '../src/domain/map/mapMockData.ts';
import { syncMapAndOccupancy } from '../src/domain/map/syncMapAndOccupancy.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 12 (TASK-41, US-12.4): logros configurables de stands y salas.

const EVENTO = MAP_SEED_EVENT_IDS[0];
const STAND = 'aaaaaaaa-0000-4000-8000-00000000000a';
const OTRO_STAND = 'bbbbbbbb-0000-4000-8000-00000000000b';
const SALA = 'cccccccc-0000-4000-8000-00000000000c';
const LOGRO_1 = 'e1400000-0000-4000-8000-000000000001';
const LOGRO_2 = 'e1400000-0000-4000-8000-000000000002';
const LOGRO_3 = 'e1400000-0000-4000-8000-000000000003';
const NUEVO = 'e1400000-0000-4000-8000-0000000000aa';

const DE_STAND = { tipo: 'STAND', id: STAND };
const DE_SALA = { tipo: 'SALA', id: SALA };

const logro = (extra = {}) => ({
  id: LOGRO_1,
  evento_id: EVENTO,
  stand_id: STAND,
  zone_id: null,
  nombre: 'Visitante',
  descripcion: null,
  ...extra,
});

function idsSecuenciales() {
  let n = 0;
  return () => `e1400000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
}

const sinCambios = (cambios) => cambios.guardar.length === 0 && cambios.quitar.length === 0;

// --- Dominio ---------------------------------------------------------------------------------

test('[US-12.4] normaliza recortando textos y guarda la descripción vacía como null', () => {
  assert.deepEqual(normalizarLogro(logro({ nombre: '  Visitante  ', descripcion: '   ' })), logro());
  assert.equal(normalizarLogro(logro({ descripcion: ' Pasa por aquí ' })).descripcion, 'Pasa por aquí');
});

test('[US-12.4] valida nombre, descripción y origen', () => {
  assert.doesNotThrow(() => validarLogro(logro()));
  assert.doesNotThrow(() => validarLogro(logro({ stand_id: null, zone_id: SALA })));
  assert.doesNotThrow(() => validarLogro(logro({ nombre: 'n'.repeat(LIMITES_LOGRO.nombreMax) })));
  assert.doesNotThrow(() => validarLogro(logro({ descripcion: 'd'.repeat(LIMITES_LOGRO.descripcionMax) })));

  const invalidos = [
    logro({ nombre: '' }),
    logro({ nombre: 'n'.repeat(LIMITES_LOGRO.nombreMax + 1) }),
    logro({ descripcion: 'd'.repeat(LIMITES_LOGRO.descripcionMax + 1) }),
    logro({ zone_id: SALA }),
    logro({ stand_id: null }),
    logro({ stand_id: 'no-es-uuid' }),
    logro({ id: 'no-es-uuid' }),
    logro({ evento_id: 'no-es-uuid' }),
  ];
  for (const invalido of invalidos) {
    assert.throws(() => validarLogro(invalido), LogroError);
  }
});

test('[US-12.4] logrosDeOrigen filtra por stand o por sala', () => {
  const logros = [logro(), logro({ id: LOGRO_2, stand_id: null, zone_id: SALA }), logro({ id: LOGRO_3, stand_id: OTRO_STAND })];
  assert.deepEqual(logrosDeOrigen(logros, DE_STAND).map((l) => l.id), [LOGRO_1]);
  assert.deepEqual(logrosDeOrigen(logros, DE_SALA).map((l) => l.id), [LOGRO_2]);
});

test('[US-12.4] calcularCambiosLogros crea, edita, conserva y quita', () => {
  const actuales = [
    logro(),
    logro({ id: LOGRO_2, nombre: 'Curioso' }),
    logro({ id: LOGRO_3, nombre: 'Se va' }),
    logro({ id: 'e1400000-0000-4000-8000-0000000000ff', stand_id: OTRO_STAND, nombre: 'Otro stand' }),
  ];
  const cambios = calcularCambiosLogros(
    actuales,
    [
      { id: LOGRO_1, nombre: ' Visitante ', descripcion: '' },
      { id: LOGRO_2, nombre: 'Muy curioso', descripcion: 'Edítame' },
      { nombre: 'Nuevo', descripcion: '' },
    ],
    DE_STAND,
    EVENTO,
    () => NUEVO,
  );

  assert.deepEqual(cambios.guardar, [
    logro({ id: LOGRO_2, nombre: 'Muy curioso', descripcion: 'Edítame' }),
    logro({ id: NUEVO, nombre: 'Nuevo' }),
  ]);
  // Los logros de otros stands no se quitan.
  assert.deepEqual(cambios.quitar, [LOGRO_3]);
});

test('[US-12.4] un id que no es del origen se trata como logro nuevo', () => {
  const ajeno = logro({ stand_id: OTRO_STAND });
  const cambios = calcularCambiosLogros([ajeno], [{ id: LOGRO_1, nombre: 'Visitante', descripcion: '' }], DE_STAND, EVENTO, () => LOGRO_2);
  assert.deepEqual(cambios, { guardar: [logro({ id: LOGRO_2 })], quitar: [] });
});

test('[US-12.4] logros de sala llevan zone_id y no stand_id', () => {
  const cambios = calcularCambiosLogros([], [{ nombre: 'Explorador', descripcion: '' }], DE_SALA, EVENTO, () => LOGRO_1);
  assert.deepEqual(cambios.guardar, [logro({ stand_id: null, zone_id: SALA, nombre: 'Explorador' })]);
});

test('[US-12.4] si un logro no es válido no devuelve cambios a medias', () => {
  assert.throws(
    () =>
      calcularCambiosLogros(
        [logro()],
        [{ nombre: 'Bien', descripcion: '' }, { nombre: '   ', descripcion: '' }],
        DE_STAND,
        EVENTO,
        idsSecuenciales(),
      ),
    LogroError,
  );
  assert.ok(sinCambios(calcularCambiosLogros([logro()], [{ id: LOGRO_1, nombre: 'Visitante', descripcion: '' }], DE_STAND, EVENTO, idsSecuenciales())));
});

// --- Repositorio SQLite y sincronización ------------------------------------------------------

class FuenteRemota {
  constructor(logros) {
    this.logros = logros;
    this.subidos = [];
  }

  async fetchSnapshot() {
    return {
      stands: [],
      zones: [],
      access_logs: [],
      users: [],
      ...(this.logros === undefined ? {} : { event_achievements: this.logros }),
    };
  }

  async upsertStands() {}

  async upsertZones() {}

  async upsertLogros(logros) {
    this.subidos.push(...logros);
  }
}

async function conBd(cuerpo) {
  const temp = createTempDatabase('your-way-logros-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = false;
  try {
    await initializeAppDatabase(temp.database);
    temp.sqlite
      .prepare(`INSERT INTO zones (id, name, max_capacity, required_role, evento_id) VALUES (?, 'Sala', 100, 'ATTENDEE', ?)`)
      .run(SALA, EVENTO);
    const insertar = temp.sqlite.prepare(
      `INSERT INTO stands (id, name, map_x, map_y, evento_id, sync_status) VALUES (?, ?, 10, 10, ?, 'SYNCED')`,
    );
    insertar.run(STAND, 'Stand A', EVENTO);
    insertar.run(OTRO_STAND, 'Stand B', EVENTO);
    await cuerpo({
      sqlite: temp.sqlite,
      mapa: new MapRepository(temp.database),
      logros: new LogroEventoRepository(temp.database, { now: () => new Date('2026-12-05T10:00:00.000Z') }),
    });
  } finally {
    globalThis.__DEV__ = wasDev;
    temp.cleanup();
  }
}

const fila = (sqlite, id) => ({
  ...sqlite.prepare('SELECT nombre, deleted_at, sync_status FROM event_achievements WHERE id = ?').get(id),
});

const remoto = (extra = {}) => ({ ...logro(), updated_at: '2026-12-05T08:00:00.000Z', deleted_at: null, ...extra });

test('[US-12.4] la tabla local rechaza un logro con stand y sala a la vez', async () => {
  await conBd(async ({ sqlite }) => {
    assert.throws(() =>
      sqlite
        .prepare(
          `INSERT INTO event_achievements (id, evento_id, stand_id, zone_id, nombre, updated_at)
           VALUES (?, ?, ?, ?, 'X', '2026-12-05T00:00:00.000Z')`,
        )
        .run(LOGRO_1, EVENTO, STAND, SALA),
    );
  });
});

test('[US-12.4] guarda los cambios PENDING y los lista por evento', async () => {
  await conBd(async ({ sqlite, logros }) => {
    await logros.guardarCambios({
      guardar: [logro({ nombre: 'Zeta' }), logro({ id: LOGRO_2, stand_id: null, zone_id: SALA, nombre: 'alfa' })],
      quitar: [],
    });
    assert.deepEqual((await logros.getLogrosDeEvento(EVENTO)).map((l) => l.nombre), ['alfa', 'Zeta']);
    assert.equal(fila(sqlite, LOGRO_1).sync_status, 'PENDING');

    sqlite.prepare(`UPDATE event_achievements SET sync_status = 'SYNCED'`).run();
    await logros.guardarCambios({ guardar: [], quitar: [LOGRO_1] });
    assert.deepEqual(fila(sqlite, LOGRO_1), { nombre: 'Zeta', deleted_at: '2026-12-05T10:00:00.000Z', sync_status: 'PENDING' });
    assert.deepEqual((await logros.getLogrosDeEvento(EVENTO)).map((l) => l.id), [LOGRO_2]);
  });
});

test('[US-12.4] no lista los logros de un stand borrado y el borrado los quita en local', async () => {
  await conBd(async ({ sqlite, mapa, logros }) => {
    await logros.guardarCambios({ guardar: [logro(), logro({ id: LOGRO_2, stand_id: OTRO_STAND })], quitar: [] });
    await mapa.markStandDeleted(STAND, '2026-12-05T11:00:00.000Z');

    assert.deepEqual((await logros.getLogrosDeEvento(EVENTO)).map((l) => l.id), [LOGRO_2]);
    assert.deepEqual(fila(sqlite, LOGRO_1), {
      nombre: 'Visitante',
      deleted_at: '2026-12-05T11:00:00.000Z',
      sync_status: 'SYNCED',
    });
  });
});

test('[US-12.4] borrar una sala quita sus logros en local', async () => {
  await conBd(async ({ sqlite, mapa, logros }) => {
    await logros.guardarCambios({ guardar: [logro({ stand_id: null, zone_id: SALA })], quitar: [] });
    await mapa.markZoneDeleted(SALA, '2026-12-05T11:00:00.000Z');
    assert.equal(fila(sqlite, LOGRO_1).deleted_at, '2026-12-05T11:00:00.000Z');
    assert.deepEqual(await logros.getLogrosDeEvento(EVENTO), []);
  });
});

test('[US-12.4] sube los logros PENDING (también los quitados) y los marca SYNCED', async () => {
  await conBd(async ({ sqlite, mapa, logros }) => {
    await logros.guardarCambios({ guardar: [logro(), logro({ id: LOGRO_2 })], quitar: [] });
    await logros.guardarCambios({ guardar: [], quitar: [LOGRO_2] });
    const fuente = new FuenteRemota([]);

    await syncMapAndOccupancy(mapa, fuente, true, undefined, EVENTO);

    assert.deepEqual(fuente.subidos.map((l) => l.id).sort(), [LOGRO_1, LOGRO_2]);
    assert.ok(fuente.subidos.find((l) => l.id === LOGRO_2).deleted_at);
    assert.equal(fila(sqlite, LOGRO_1).sync_status, 'SYNCED');
    assert.equal(fila(sqlite, LOGRO_2).sync_status, 'SYNCED');
  });
});

test('[US-12.4] sin conexión no sube nada y los logros siguen PENDING', async () => {
  await conBd(async ({ sqlite, mapa, logros }) => {
    await logros.guardarCambios({ guardar: [logro()], quitar: [] });
    const fuente = new FuenteRemota([]);
    await syncMapAndOccupancy(mapa, fuente, false, undefined, EVENTO);
    assert.equal(fuente.subidos.length, 0);
    assert.equal(fila(sqlite, LOGRO_1).sync_status, 'PENDING');
  });
});

test('[US-12.4] un cambio durante la subida deja el logro PENDING', async () => {
  await conBd(async ({ sqlite, mapa, logros }) => {
    await logros.guardarCambios({ guardar: [logro()], quitar: [] });
    const fuente = new FuenteRemota([]);
    fuente.upsertLogros = async (subidos) => {
      fuente.subidos.push(...subidos);
      sqlite
        .prepare(`UPDATE event_achievements SET nombre = 'Cambiado', updated_at = '2099-01-01T00:00:00.000Z' WHERE id = ?`)
        .run(LOGRO_1);
    };
    await syncMapAndOccupancy(mapa, fuente, true, undefined, EVENTO);
    assert.equal(fila(sqlite, LOGRO_1).sync_status, 'PENDING');
  });
});

test('[US-12.4] baja los logros remotos sin pisar los PENDING locales', async () => {
  await conBd(async ({ sqlite, mapa, logros }) => {
    await logros.guardarCambios({ guardar: [logro({ nombre: 'Local' })], quitar: [] });
    const fuente = new FuenteRemota([
      remoto({ nombre: 'Remoto' }),
      remoto({ id: LOGRO_2, stand_id: null, zone_id: SALA, nombre: 'De sala' }),
      remoto({ id: LOGRO_3, nombre: 'Quitado', deleted_at: '2026-12-05T09:00:00.000Z' }),
    ]);
    fuente.upsertLogros = async () => {};
    mapa.markLogroSynced = async () => {};

    await syncMapAndOccupancy(mapa, fuente, true, undefined, EVENTO);

    assert.equal(fila(sqlite, LOGRO_1).nombre, 'Local');
    assert.deepEqual(fila(sqlite, LOGRO_2), { nombre: 'De sala', deleted_at: null, sync_status: 'SYNCED' });
    assert.deepEqual((await logros.getLogrosDeEvento(EVENTO)).map((l) => l.id).sort(), [LOGRO_1, LOGRO_2]);
  });
});

test('[US-12.4] si el servidor no tiene la tabla no toca los logros locales', async () => {
  await conBd(async ({ sqlite, mapa, logros }) => {
    sqlite
      .prepare(
        `INSERT INTO event_achievements (id, evento_id, stand_id, nombre, updated_at, sync_status)
         VALUES (?, ?, ?, 'Guardado', '2026-12-05T08:00:00.000Z', 'SYNCED')`,
      )
      .run(LOGRO_1, EVENTO, STAND);
    await syncMapAndOccupancy(mapa, new FuenteRemota(undefined), true, undefined, EVENTO);
    assert.deepEqual((await logros.getLogrosDeEvento(EVENTO)).map((l) => l.nombre), ['Guardado']);
  });
});
