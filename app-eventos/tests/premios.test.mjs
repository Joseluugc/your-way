import assert from 'node:assert/strict';
import test from 'node:test';
import { MapRepository } from '../src/database/MapRepository.ts';
import { PrizeTierRepository } from '../src/database/PrizeTierRepository.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { readWristband } from '../src/domain/b2b/doorAccess.ts';
import { puedeGestionarEvento } from '../src/domain/eventos/permisosEvento.ts';
import { calcularProgreso, construirPasaporte } from '../src/domain/gamification/passportView.ts';
import {
  MENSAJE_SIN_RED_PREMIO,
  PremioError,
  calcularCambiosTramos,
  describirConsulta,
  describirEntrega,
  formatearHoraEntrega,
  mensajeLecturaSalida,
  parsearConsultaPremio,
  parsearResultadoEntrega,
  validarTramos,
} from '../src/domain/gamification/premios.ts';
import { MAP_SEED_EVENT_IDS } from '../src/domain/map/mapMockData.ts';
import { syncMapAndOccupancy } from '../src/domain/map/syncMapAndOccupancy.ts';
import { NfcReadError } from '../src/domain/nfc/nfcReader.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 12 (TASK-44, US-12.7): tramos de premio y escaneo de salida.

const EVENTO = MAP_SEED_EVENT_IDS[0];
const T0 = 'e1600000-0000-4000-8000-000000000001';
const T50 = 'e1600000-0000-4000-8000-000000000002';
const T100 = 'e1600000-0000-4000-8000-000000000003';

const tramo = (id, porcentaje_minimo, premio) => ({ id, evento_id: EVENTO, porcentaje_minimo, premio });
const TRAMOS = [tramo(T0, 0, 'Pegatina'), tramo(T50, 50, 'Taza'), tramo(T100, 100, 'Camiseta')];

function idsSecuenciales() {
  let n = 0;
  return () => `e16000aa-0000-4000-8000-${String(++n).padStart(12, '0')}`;
}

// --- Validación y cambios de tramos ----------------------------------------------------------

test('[US-12.7] validarTramos normaliza y acepta 0–100 sin repetir', () => {
  assert.deepEqual(
    validarTramos([
      { porcentaje: ' 0 ', premio: ' Pegatina ' },
      { id: T100, porcentaje: '100', premio: 'Camiseta' },
    ]),
    [
      { porcentaje_minimo: 0, premio: 'Pegatina' },
      { id: T100, porcentaje_minimo: 100, premio: 'Camiseta' },
    ],
  );
  assert.deepEqual(validarTramos([]), []);
});

test('[US-12.7] validarTramos rechaza porcentajes no enteros, fuera de rango o repetidos y premios vacíos o largos', () => {
  for (const porcentaje of ['', '-1', '101', '50.5', 'abc', '1e2']) {
    assert.throws(() => validarTramos([{ porcentaje, premio: 'Taza' }]), PremioError, porcentaje);
  }
  assert.throws(
    () => validarTramos([{ porcentaje: '50', premio: 'Taza' }, { porcentaje: '050', premio: 'Gorra' }]),
    /dos tramos con el 50 %/,
  );
  assert.throws(() => validarTramos([{ porcentaje: '10', premio: '   ' }]), /Escribe el premio/);
  assert.throws(() => validarTramos([{ porcentaje: '10', premio: 'x'.repeat(101) }]), /100 caracteres/);
  assert.doesNotThrow(() => validarTramos([{ porcentaje: '10', premio: 'x'.repeat(100) }]));
});

test('[US-12.7] calcularCambiosTramos conserva, edita el premio, sustituye al cambiar el porcentaje y quita', () => {
  const cambios = calcularCambiosTramos(
    TRAMOS,
    [
      { id: T0, porcentaje: '0', premio: 'Pegatina' }, // sin cambios
      { id: T50, porcentaje: '50', premio: 'Taza grande' }, // premio editado
      { id: T100, porcentaje: '90', premio: 'Camiseta' }, // porcentaje cambiado → nuevo
      { porcentaje: '25', premio: 'Chapa' }, // nuevo
    ],
    EVENTO,
    idsSecuenciales(),
  );
  assert.deepEqual(cambios.guardar, [
    tramo(T50, 50, 'Taza grande'),
    tramo('e16000aa-0000-4000-8000-000000000001', 90, 'Camiseta'),
    tramo('e16000aa-0000-4000-8000-000000000002', 25, 'Chapa'),
  ]);
  assert.deepEqual(cambios.quitar, [T100]);
});

test('[US-12.7] intercambiar porcentajes quita los dos tramos y crea dos nuevos', () => {
  const cambios = calcularCambiosTramos(
    TRAMOS.slice(1),
    [
      { id: T50, porcentaje: '100', premio: 'Taza' },
      { id: T100, porcentaje: '50', premio: 'Camiseta' },
    ],
    EVENTO,
    idsSecuenciales(),
  );
  assert.deepEqual(cambios.quitar.sort(), [T100, T50].sort());
  assert.equal(cambios.guardar.length, 2);
  assert.ok(cambios.guardar.every((t) => t.id !== T50 && t.id !== T100));
});

test('[US-12.7] si un tramo no es válido no devuelve cambios a medias', () => {
  assert.throws(
    () => calcularCambiosTramos(TRAMOS, [{ porcentaje: '20', premio: 'Gorra' }, { porcentaje: '200', premio: 'X' }], EVENTO, idsSecuenciales()),
    PremioError,
  );
});

// --- Progreso del pasaporte con tramos --------------------------------------------------------

test('[US-12.6] el pasaporte elige el tramo actual y el siguiente con los tramos de SQLite', () => {
  const stands = ['a', 'b', 'c'].map((id) => ({ id, name: id, evento_id: EVENTO, deleted_at: null }));
  const datos = construirPasaporte({
    stands,
    sellos: [{ id: 's1', stand_id: 'a', scanned_at: '2026-12-05T10:00:00.000Z' }],
    valoraciones: [],
    xpPorSello: new Map(),
    xpTotal: 100,
    tramos: TRAMOS,
  });
  const progreso = calcularProgreso(datos.sellos, datos.tramos);
  assert.equal(progreso.porcentaje, 33);
  assert.equal(progreso.tramoActual?.premio, 'Pegatina');
  assert.equal(progreso.siguienteTramo?.premio, 'Taza');
});

// --- Resultados de las RPC --------------------------------------------------------------------

test('[US-12.7] parsea la consulta del servidor y la describe con texto', () => {
  const consulta = parsearConsultaPremio({
    resultado: 'consulta', sellados: 2, total: 3, porcentaje: 66, premio: 'Taza', entrega: null,
  });
  assert.deepEqual(describirConsulta(consulta), {
    tono: 'ok', titulo: 'Le corresponde: Taza', detalle: '66 % completado (2 de 3 stands).',
  });

  const sinPremio = parsearConsultaPremio({
    resultado: 'consulta', sellados: 0, total: 0, porcentaje: 0, premio: null, entrega: null,
  });
  assert.deepEqual(describirConsulta(sinPremio), {
    tono: 'aviso', titulo: 'Sin premio', detalle: 'El evento aún no tiene stands.',
  });

  const entregadoAt = '2026-12-05T17:05:00.000Z';
  const yaEntregado = parsearConsultaPremio({
    resultado: 'consulta', sellados: 3, total: 3, porcentaje: 100, premio: 'Camiseta',
    entrega: { premio: 'Taza', porcentaje: 50, entregado_at: entregadoAt },
  });
  assert.equal(describirConsulta(yaEntregado).titulo, `Ya se entregó: Taza, ${formatearHoraEntrega(entregadoAt)}`);

  assert.deepEqual(parsearConsultaPremio({ resultado: 'no_autorizado' }), { resultado: 'no_autorizado' });
  for (const malo of [null, [], { resultado: 'consulta', porcentaje: 101, sellados: 0, total: 0, premio: null, entrega: null },
    { resultado: 'consulta', porcentaje: 10, sellados: 1, total: 10, premio: null, entrega: { premio: 'x' } }]) {
    assert.throws(() => parsearConsultaPremio(malo));
  }
});

test('[US-12.7] parsea la entrega: entregado, ya entregado (dos móviles), sin premio y errores', () => {
  assert.deepEqual(
    describirEntrega(parsearResultadoEntrega({ resultado: 'entregado', premio: 'Taza', porcentaje: 66 })),
    { tono: 'ok', titulo: 'Premio entregado', detalle: 'Taza (66 % completado).' },
  );
  const entregadoAt = '2026-12-05T17:05:00.000Z';
  const segundo = parsearResultadoEntrega({
    resultado: 'ya_entregado', premio: 'Taza', porcentaje: 66, entregado_at: entregadoAt,
  });
  assert.equal(describirEntrega(segundo).titulo, `Ya se entregó: Taza, ${formatearHoraEntrega(entregadoAt)}`);
  assert.equal(describirEntrega(parsearResultadoEntrega({ resultado: 'sin_premio', porcentaje: 10 })).titulo, 'Sin premio');
  assert.equal(describirEntrega({ resultado: 'no_es_miembro' }).titulo, 'No es miembro del evento');
  assert.throws(() => parsearResultadoEntrega({ resultado: 'entregado', premio: 'Taza' }));
  assert.throws(() => parsearResultadoEntrega({ resultado: 'ya_entregado', premio: 'Taza', porcentaje: 1 }));
  assert.equal(MENSAJE_SIN_RED_PREMIO, 'Necesitas conexión para entregar el premio');
});

test('[US-12.7] cada resultado lleva texto, no solo tono', () => {
  const vistas = [
    describirEntrega({ resultado: 'entregado', premio: 'Taza', porcentaje: 50 }),
    describirEntrega({ resultado: 'sin_premio', porcentaje: 0 }),
    describirEntrega({ resultado: 'no_autorizado' }),
    describirConsulta({ resultado: 'no_es_miembro' }),
  ];
  for (const vista of vistas) {
    assert.ok(vista.titulo.length > 0 && vista.detalle.length > 0);
  }
});

// --- Lectura de la pulsera en la salida -------------------------------------------------------

const ANA = { id: 'd1000000-0000-4000-8000-000000000001', name: 'Ana Gómez', role: 'ATTENDEE' };

function depsLectura({ uid = '04:A1:00:00:00:01', error = null, fila } = {}) {
  return {
    reader: {
      readTag: async () => {
        if (error) throw error;
        return { uid, source: 'SIMULATED', techTypes: [], ndefTexts: [], pulsera: { ok: false, motivo: 'UNKNOWN_RECORD' } };
      },
    },
    // Pulsera demo sin registro p1: se resuelve por el `nfc_tags` local del evento.
    tags: {
      buscarEtiquetaActiva: async () => (fila === undefined ? { type: 'USER_WRISTBAND', userId: ANA.id } : fila),
    },
    users: { findUserById: async (id) => (id === ANA.id ? { ...ANA, eventoId: EVENTO } : null) },
  };
}

test('[US-12.7] la salida identifica a la persona de la pulsera o explica por qué no', async () => {
  assert.deepEqual(await readWristband(depsLectura(), EVENTO), { kind: 'WRISTBAND', user: ANA });

  const estand = await readWristband(depsLectura({ fila: { type: 'STAND_POINT', userId: null } }), EVENTO);
  assert.equal(mensajeLecturaSalida(estand), 'Esa etiqueta no es una pulsera de asistente.');

  const desconocida = await readWristband(depsLectura({ fila: null }), EVENTO);
  assert.match(mensajeLecturaSalida(desconocida), /Pulsera sin vincular/);

  const fallo = await readWristband(depsLectura({ error: new NfcReadError('TIMEOUT', 'x') }), EVENTO);
  assert.match(mensajeLecturaSalida(fallo), /No se pudo leer/);

  const cancelada = await readWristband(depsLectura({ error: new NfcReadError('CANCELLED', 'x') }), EVENTO);
  assert.equal(mensajeLecturaSalida(cancelada), null);
});

// --- Permisos ---------------------------------------------------------------------------------

test('[US-12.7] solo el STAFF del evento y el ADMIN organizador gestionan premios', () => {
  const evento = { id: EVENTO, organizador_id: 'elena', finalizado_at: null, deleted_at: null };
  const staff = { id: 'diego', rol: 'USER', evento: { id: EVENTO, titulo: 'Demo', rol: 'STAFF' } };
  assert.equal(puedeGestionarEvento({ id: 'elena', rol: 'ADMIN', evento: null }, evento), true);
  assert.equal(puedeGestionarEvento(staff, evento), true);
  assert.equal(puedeGestionarEvento({ id: 'irene', rol: 'ADMIN', evento: null }, evento), false);
  assert.equal(puedeGestionarEvento({ ...staff, evento: { ...staff.evento, rol: 'ATTENDEE' } }, evento), false);
  assert.equal(puedeGestionarEvento({ ...staff, evento: { ...staff.evento, id: 'otro' } }, evento), false);
  assert.equal(puedeGestionarEvento(staff, { ...evento, finalizado_at: '2026-12-05T00:00:00.000Z' }), false);
  assert.equal(puedeGestionarEvento(null, evento), false);
});

// --- Repositorio SQLite y sincronización ------------------------------------------------------

class FuenteRemota {
  constructor(tramos, rechazar = []) {
    this.tramos = tramos;
    this.rechazar = rechazar;
    this.subidos = [];
  }

  async fetchSnapshot() {
    return {
      stands: [],
      zones: [],
      access_logs: [],
      users: [],
      ...(this.tramos === undefined ? {} : { prize_tiers: this.tramos }),
    };
  }

  async upsertStands() {}

  async upsertZones() {}

  async upsertTramos(tramos) {
    this.subidos.push(...tramos);
    return this.rechazar;
  }
}

async function conBd(cuerpo) {
  const temp = createTempDatabase('your-way-premios-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = false;
  try {
    await initializeAppDatabase(temp.database);
    await cuerpo({
      sqlite: temp.sqlite,
      mapa: new MapRepository(temp.database),
      tramos: new PrizeTierRepository(temp.database, { now: () => new Date('2026-12-05T10:00:00.000Z') }),
    });
  } finally {
    globalThis.__DEV__ = wasDev;
    temp.cleanup();
  }
}

const fila = (sqlite, id) => ({
  ...sqlite.prepare('SELECT premio, deleted_at, sync_status FROM prize_tiers WHERE id = ?').get(id),
});

test('[US-12.7] la tabla local rechaza porcentajes fuera de 0–100 y premios vacíos', async () => {
  await conBd(async ({ sqlite }) => {
    const insertar = sqlite.prepare(
      `INSERT INTO prize_tiers (id, evento_id, porcentaje_minimo, premio, updated_at) VALUES (?, ?, ?, ?, 'x')`,
    );
    assert.throws(() => insertar.run(T0, EVENTO, 101, 'Taza'));
    assert.throws(() => insertar.run(T0, EVENTO, 10, '  '));
  });
});

test('[US-12.7] guarda los tramos PENDING, los lista ordenados y quita con deleted_at', async () => {
  await conBd(async ({ sqlite, tramos }) => {
    await tramos.guardarCambios({ guardar: [TRAMOS[2], TRAMOS[0]], quitar: [] });
    assert.deepEqual((await tramos.getTramos(EVENTO)).map((t) => t.porcentaje_minimo), [0, 100]);
    assert.equal(fila(sqlite, T0).sync_status, 'PENDING');

    sqlite.prepare(`UPDATE prize_tiers SET sync_status = 'SYNCED'`).run();
    await tramos.guardarCambios({ guardar: [], quitar: [T100] });
    assert.deepEqual(fila(sqlite, T100), {
      premio: 'Camiseta', deleted_at: '2026-12-05T10:00:00.000Z', sync_status: 'PENDING',
    });
    assert.deepEqual((await tramos.getTramos(EVENTO)).map((t) => t.id), [T0]);
  });
});

test('[US-12.7] sube los tramos PENDING con el mapa y los marca SYNCED salvo los rechazados', async () => {
  await conBd(async ({ sqlite, mapa, tramos }) => {
    await tramos.guardarCambios({ guardar: TRAMOS, quitar: [] });
    const fuente = new FuenteRemota([], [T50]);

    await syncMapAndOccupancy(mapa, fuente, true, undefined, EVENTO);

    assert.deepEqual(fuente.subidos.map((t) => t.id).sort(), [T0, T50, T100].sort());
    assert.equal(fila(sqlite, T0).sync_status, 'SYNCED');
    assert.equal(fila(sqlite, T50).sync_status, 'PENDING');
  });
});

test('[US-12.7] sin conexión los tramos siguen PENDING', async () => {
  await conBd(async ({ sqlite, mapa, tramos }) => {
    await tramos.guardarCambios({ guardar: [TRAMOS[0]], quitar: [] });
    const fuente = new FuenteRemota([]);
    await syncMapAndOccupancy(mapa, fuente, false, undefined, EVENTO);
    assert.equal(fuente.subidos.length, 0);
    assert.equal(fila(sqlite, T0).sync_status, 'PENDING');
  });
});

test('[US-12.7] baja los tramos remotos sin pisar los PENDING y respeta su ausencia', async () => {
  await conBd(async ({ sqlite, mapa, tramos }) => {
    await tramos.guardarCambios({ guardar: [tramo(T0, 0, 'Local')], quitar: [] });
    const remoto = (t, extra = {}) => ({ ...t, updated_at: '2026-12-05T08:00:00.000Z', deleted_at: null, ...extra });
    const fuente = new FuenteRemota([
      remoto(tramo(T0, 0, 'Remoto')),
      remoto(TRAMOS[1]),
      remoto(TRAMOS[2], { deleted_at: '2026-12-05T09:00:00.000Z' }),
    ]);
    mapa.markTramoSynced = async () => {};

    await syncMapAndOccupancy(mapa, fuente, true, undefined, EVENTO);

    assert.equal(fila(sqlite, T0).premio, 'Local');
    assert.deepEqual((await tramos.getTramos(EVENTO)).map((t) => t.premio), ['Local', 'Taza']);

    await syncMapAndOccupancy(mapa, new FuenteRemota(undefined), true, undefined, EVENTO);
    assert.equal((await tramos.getTramos(EVENTO)).length, 2);
  });
});
