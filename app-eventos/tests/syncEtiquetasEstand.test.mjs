import assert from 'node:assert/strict';
import test from 'node:test';
import { EtiquetaEstandRepository } from '../src/database/EtiquetaEstandRepository.ts';
import { PulseraRepository } from '../src/database/PulseraRepository.ts';
import { DEMO_EVENTO, DEMO_NFC_TAGS, DEMO_STANDS } from '../src/database/demoSeedData.ts';
import { initializeAppDatabase, initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { motivoRechazoEtiqueta, syncEtiquetasEstand } from '../src/domain/nfc/syncEtiquetasEstand.ts';
import { bajarPulseras } from '../src/domain/nfc/syncPulseras.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 16 (US-16.3): subida y bajada de las pegatinas de los estands.

const EVENTO = DEMO_EVENTO.id;
const [TECH, AI_LAB, RINCON] = DEMO_STANDS;
const AHORA = new Date('2026-12-07T12:00:00.000Z');
const id = (n) => `e1600000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PEGATINA_TECH = DEMO_NFC_TAGS.find((tag) => tag.stand_id === TECH.id);

async function conBase(prueba) {
  const temp = createTempDatabase('your-way-sync-etiquetas-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = true;
  try {
    await initializeAppDatabase(temp.database);
  } finally {
    globalThis.__DEV__ = wasDev;
  }
  try {
    await prueba({
      ...temp,
      etiquetas: new EtiquetaEstandRepository(temp.database),
      pulseras: new PulseraRepository(temp.database),
    });
  } finally {
    temp.cleanup();
  }
}

/** Remoto falso: registra las llamadas y responde con los errores indicados por id. */
function remoto({ insertar: errInsertar = {}, liberar: errLiberar = {} } = {}) {
  const llamadas = [];
  return {
    llamadas,
    async insertar(etiqueta) {
      llamadas.push(`insertar:${etiqueta.id}:${etiqueta.standId}`);
      return errInsertar[etiqueta.id] ?? null;
    },
    async liberar(filaId) {
      llamadas.push(`liberar:${filaId}`);
      return errLiberar[filaId] ?? null;
    },
  };
}

const fila = (sqlite, filaId) => {
  const row = sqlite.prepare('SELECT deleted_at, sync_status, rechazo FROM nfc_tags WHERE id = ?').get(filaId);
  return row ? { ...row } : null;
};

const asignar = (etiquetas, n, standId, uid) =>
  etiquetas.guardarAsignacion({ id: id(n), uid, standId, eventoId: EVENTO }, AHORA.toISOString());

test('sube primero la retirada de la anterior y después la nueva, y las marca sincronizadas', async () => {
  await conBase(async ({ sqlite, etiquetas }) => {
    await asignar(etiquetas, 1, TECH.id, '04E16000000001');
    const remote = remoto();
    const resultado = await syncEtiquetasEstand(EVENTO, { local: etiquetas, remote, now: () => AHORA });
    assert.deepEqual(remote.llamadas, [`liberar:${PEGATINA_TECH.id}`, `insertar:${id(1)}:${TECH.id}`]);
    assert.deepEqual(resultado, { subidas: 2, rechazadas: [], pendientes: 0 });
    assert.equal(fila(sqlite, id(1)).sync_status, 'synced');
    assert.equal(fila(sqlite, PEGATINA_TECH.id).sync_status, 'synced');
  });
});

test('un 23505 o un 42501 dejan la pegatina rechazada con su motivo; 23503 y la red, pendiente', async () => {
  await conBase(async ({ sqlite, etiquetas }) => {
    await etiquetas.quitar(TECH.id, AHORA.toISOString());
    await etiquetas.quitar(AI_LAB.id, AHORA.toISOString());
    await etiquetas.quitar(RINCON.id, AHORA.toISOString());
    sqlite.prepare(`UPDATE nfc_tags SET sync_status = 'synced' WHERE type = 'STAND_POINT'`).run();
    await asignar(etiquetas, 1, TECH.id, '04E16000000001');
    await asignar(etiquetas, 2, AI_LAB.id, '04E16000000002');
    await asignar(etiquetas, 3, RINCON.id, '04E16000000003');
    const remote = remoto({
      insertar: {
        [id(1)]: { code: '23505', message: 'duplicate key value violates unique constraint "nfc_tags_punto_por_stand"' },
        [id(2)]: { code: '23505', message: 'duplicate key value violates unique constraint "nfc_tags_uid_por_evento"' },
        [id(3)]: { code: '23503', message: 'insert or update violates foreign key constraint' },
      },
    });
    const avisos = console.warn;
    console.warn = () => {};
    let resultado;
    try {
      resultado = await syncEtiquetasEstand(EVENTO, { local: etiquetas, remote, now: () => AHORA });
    } finally {
      console.warn = avisos;
    }
    assert.deepEqual(resultado.rechazadas, ['ESTAND_CON_OTRA_ETIQUETA', 'ETIQUETA_EN_USO']);
    assert.equal(resultado.pendientes, 1);
    assert.equal(fila(sqlite, id(1)).rechazo, 'ESTAND_CON_OTRA_ETIQUETA');
    assert.ok(fila(sqlite, id(1)).deleted_at);
    assert.equal(fila(sqlite, id(2)).rechazo, 'ETIQUETA_EN_USO');
    assert.deepEqual(fila(sqlite, id(3)), { deleted_at: null, sync_status: 'pending', rechazo: null });
  });
});

test('motivoRechazoEtiqueta: 42501 y 23514 no se permiten; la red y el 23503 se reintentan', () => {
  assert.equal(motivoRechazoEtiqueta({ code: '42501', message: 'rls' }), 'NO_PERMITIDA');
  assert.equal(motivoRechazoEtiqueta({ code: '23514', message: 'check' }), 'NO_PERMITIDA');
  assert.equal(motivoRechazoEtiqueta({ code: '23503', message: 'fk' }), null);
  assert.equal(motivoRechazoEtiqueta({ message: 'Network request failed' }), null);
});

test('sin red la retirada sigue pendiente y no se intenta subir la nueva', async () => {
  await conBase(async ({ sqlite, etiquetas }) => {
    await asignar(etiquetas, 1, TECH.id, '04E16000000001');
    const remote = remoto({ liberar: { [PEGATINA_TECH.id]: { message: 'Network request failed' } } });
    const resultado = await syncEtiquetasEstand(EVENTO, { local: etiquetas, remote, now: () => AHORA });
    assert.deepEqual(remote.llamadas, [`liberar:${PEGATINA_TECH.id}`]);
    assert.equal(resultado.pendientes, 2);
    assert.equal(fila(sqlite, id(1)).sync_status, 'pending');
  });
});

// ── Bajada junto con las pulseras ───────────────────────────────────────

const remota = (n, uid, standId, updatedAt, deletedAt = null) => ({
  id: id(n),
  uid,
  type: 'STAND_POINT',
  userId: null,
  standId,
  eventoId: EVENTO,
  createdAt: '2026-12-07T09:00:00.000Z',
  updatedAt,
  deletedAt,
});

const servidor = (filas) => ({
  async paginaDelEvento(eventoId, desde, limite) {
    const clave = (f) => `${f.updatedAt}|${f.id}`;
    const pagina = filas
      .filter((f) => f.eventoId === eventoId)
      .filter((f) => !desde || clave(f) > `${desde.updatedAt}|${desde.id}`)
      .sort((a, b) => (clave(a) < clave(b) ? -1 : 1))
      .slice(0, limite);
    return { filas: pagina, error: null };
  },
});

test('baja las pegatinas de los estands: retira la anterior del estand y guarda la nueva', async () => {
  await conBase(async ({ sqlite, pulseras, etiquetas }) => {
    const remote = servidor([remota(10, '04:E1:60:00:00:00:10', TECH.id, '2026-12-07T10:00:00.000000+00:00')]);
    await bajarPulseras(EVENTO, { local: pulseras, remote, now: () => AHORA });
    const activa = await etiquetas.etiquetaActiva(TECH.id);
    assert.equal(activa.id, id(10));
    assert.equal(activa.uid, '04E16000000010');
    assert.equal(activa.syncStatus, 'synced');
    assert.ok(fila(sqlite, PEGATINA_TECH.id).deleted_at);
  });
});

test('si el servidor ya da otra pegatina al estand, anula la asignación propia pendiente', async () => {
  await conBase(async ({ sqlite, pulseras, etiquetas }) => {
    await asignar(etiquetas, 1, TECH.id, '04E16000000001');
    const remote = servidor([remota(10, '04E16000000010', TECH.id, '2026-12-07T10:00:00.000000+00:00')]);
    await bajarPulseras(EVENTO, { local: pulseras, remote, now: () => AHORA });
    assert.equal(fila(sqlite, id(1)).rechazo, 'ESTAND_CON_OTRA_ETIQUETA');
    assert.equal((await etiquetas.etiquetaActiva(TECH.id)).id, id(10));
  });
});

test('una pegatina activa de un estand que no está en el móvil detiene la bajada sin aplicar nada', async () => {
  await conBase(async ({ sqlite, pulseras }) => {
    const desconocido = 'e1600000-0000-4000-8000-0000000000ff';
    const remote = servidor([
      remota(10, '04E16000000010', TECH.id, '2026-12-07T10:00:00.000000+00:00'),
      remota(11, '04E16000000011', desconocido, '2026-12-07T10:00:01.000000+00:00'),
    ]);
    await assert.rejects(bajarPulseras(EVENTO, { local: pulseras, remote, now: () => AHORA }));
    assert.equal(fila(sqlite, id(10)), null);
    const cursor = sqlite.prepare('SELECT 1 FROM local_sync_state WHERE scope = ?').get(`nfc_tags:${EVENTO}`);
    assert.equal(cursor, undefined);
  });
});

test('una pegatina liberada de un estand que no está en el móvil se ignora', async () => {
  await conBase(async ({ sqlite, pulseras }) => {
    const desconocido = 'e1600000-0000-4000-8000-0000000000ff';
    const remote = servidor([
      remota(11, '04E16000000011', desconocido, '2026-12-07T10:00:01.000000+00:00', '2026-12-07T10:00:01.000Z'),
    ]);
    const resultado = await bajarPulseras(EVENTO, { local: pulseras, remote, now: () => AHORA });
    assert.equal(resultado.bajadas, 1);
    assert.equal(fila(sqlite, id(11)), null);
  });
});

test('migración de la Spec 16 (user_version 28): admite los motivos de pegatina y borra los cursores de nfc_tags', async () => {
  const temp = createTempDatabase('your-way-migracion-spec16-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database, 27);
    temp.sqlite.prepare(`INSERT INTO local_sync_state (scope, last_synced_at) VALUES ('nfc_tags:e1', 'x|y')`).run();
    temp.sqlite.prepare(`INSERT INTO local_sync_state (scope, last_synced_at) VALUES ('leads:e1', 'x|y')`).run();
    await runMigrations(temp.database);
    const scopes = temp.sqlite.prepare('SELECT scope FROM local_sync_state ORDER BY scope').all().map((r) => r.scope);
    assert.ok(!scopes.includes('nfc_tags:e1'));
    assert.ok(scopes.includes('leads:e1'));
    temp.sqlite
      .prepare(`INSERT INTO nfc_tags (id, uid, type, user_id, deleted_at, rechazo) VALUES ('r', '04E16000000050', 'USER_WRISTBAND', 'u', 't', 'ETIQUETA_EN_USO')`)
      .run();
  } finally {
    temp.cleanup();
  }
});
