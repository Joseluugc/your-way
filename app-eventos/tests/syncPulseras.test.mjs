import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { PulseraRepository } from '../src/database/PulseraRepository.ts';
import { motivoRechazo, syncPulseras } from '../src/domain/nfc/syncPulseras.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 15: subida de las pulseras vinculadas o liberadas sin red (RLS de la 0018).

const EVENTO = 'f1510000-0000-4000-8000-000000000001';
const ANA = 'f1510000-0000-4000-8000-000000000101';
const OTRA_CUENTA = 'f1510000-0000-4000-8000-000000000102';
const AHORA = new Date('2026-12-07T12:00:00.000Z');
const id = (n) => `f1510000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function conBase(prueba) {
  const temp = createTempDatabase('your-way-sync-pulseras-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database);
    await prueba({ ...temp, local: new PulseraRepository(temp.database) });
  } finally {
    temp.cleanup();
  }
}

function insertar(sqlite, n, uid, { userId = ANA, deletedAt = null, sync = 'pending', creada } = {}) {
  sqlite
    .prepare(
      `INSERT INTO nfc_tags (id, uid, type, user_id, evento_id, created_at, deleted_at, sync_status)
       VALUES (?, ?, 'USER_WRISTBAND', ?, ?, ?, ?, ?)`,
    )
    .run(id(n), uid, userId, EVENTO, creada ?? `2026-12-07T10:00:0${n % 10}.000Z`, deletedAt, sync);
}

/** Remoto falso: registra las llamadas y responde con los errores indicados por id. */
function remoto({ insertar: errInsertar = {}, liberar: errLiberar = {} } = {}) {
  const llamadas = [];
  return {
    llamadas,
    async insertar(pulsera) {
      llamadas.push(`insertar:${pulsera.id}`);
      return errInsertar[pulsera.id] ?? null;
    },
    async liberar(filaId, deletedAt) {
      llamadas.push(`liberar:${filaId}:${deletedAt}`);
      return errLiberar[filaId] ?? null;
    },
  };
}

const estado = (sqlite) =>
  sqlite
    .prepare('SELECT id, deleted_at, sync_status, rechazo FROM nfc_tags ORDER BY id')
    .all()
    .map((fila) => ({ ...fila }));

test('sube primero las liberaciones y después las vinculaciones, solo de la persona', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertar(sqlite, 1, '04110000000001', { deletedAt: '2026-12-07T11:00:00.000Z' });
    insertar(sqlite, 2, '04110000000002');
    insertar(sqlite, 3, '04110000000003', { userId: OTRA_CUENTA });
    const remote = remoto();

    const resultado = await syncPulseras(ANA, { local, remote, now: () => AHORA });

    assert.deepEqual(remote.llamadas, [`liberar:${id(1)}:2026-12-07T11:00:00.000Z`, `insertar:${id(2)}`]);
    assert.deepEqual(resultado, { subidas: 2, rechazadas: [], pendientes: 0 });
    assert.deepEqual(
      estado(sqlite).map((fila) => fila.sync_status),
      ['synced', 'synced', 'pending'],
      'la fila de otra cuenta del dispositivo no se toca',
    );
  });
});

test('un 23505 rechaza la vinculación: borrado lógico, synced y motivo', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertar(sqlite, 1, '04110000000001');
    insertar(sqlite, 2, '04110000000002', { userId: ANA, creada: '2026-12-07T10:00:05.000Z' });
    // Para el segundo, el índice de una pulsera por miembro (otra activa en el servidor).
    const remote = remoto({
      insertar: {
        [id(1)]: { code: '23505', message: 'duplicate key value violates unique constraint "nfc_tags_uid_por_evento"' },
        [id(2)]: { code: '23505', message: 'duplicate key value violates unique constraint "nfc_tags_pulsera_por_miembro"' },
      },
    });

    const resultado = await syncPulseras(ANA, { local, remote, now: () => AHORA });

    assert.deepEqual(resultado.rechazadas, ['PULSERA_DE_OTRO', 'OTRA_PULSERA_ACTIVA']);
    assert.deepEqual(estado(sqlite), [
      { id: id(1), deleted_at: AHORA.toISOString(), sync_status: 'synced', rechazo: 'PULSERA_DE_OTRO' },
      { id: id(2), deleted_at: AHORA.toISOString(), sync_status: 'synced', rechazo: 'OTRA_PULSERA_ACTIVA' },
    ]);
    const ultima = await local.ultimaPulsera(ANA, EVENTO);
    assert.equal(ultima.rechazo, 'OTRA_PULSERA_ACTIVA');
  });
});

test('42501 o 23514 rechazan como NO_PERMITIDA; 23503 o la red la dejan pendiente', async () => {
  assert.equal(motivoRechazo({ code: '42501', message: 'rls' }), 'NO_PERMITIDA');
  assert.equal(motivoRechazo({ code: '23514', message: 'check' }), 'NO_PERMITIDA');
  assert.equal(motivoRechazo({ code: '23503', message: 'fk' }), null);
  assert.equal(motivoRechazo({ message: 'Network request failed' }), null);

  await conBase(async ({ sqlite, local }) => {
    insertar(sqlite, 1, '04110000000001');
    insertar(sqlite, 2, '04110000000002', { creada: '2026-12-07T10:00:05.000Z' });
    insertar(sqlite, 3, '04110000000003', { creada: '2026-12-07T10:00:06.000Z' });
    const remote = remoto({
      insertar: {
        [id(1)]: { code: '23503', message: 'fk' },
        [id(2)]: { message: 'Network request failed' },
      },
    });

    const resultado = await syncPulseras(ANA, { local, remote, now: () => AHORA });

    assert.deepEqual(remote.llamadas, [`insertar:${id(1)}`, `insertar:${id(2)}`], 'sin red no sigue');
    assert.deepEqual(resultado, { subidas: 0, rechazadas: [], pendientes: 3 });
  });
});

test('si una liberación no sube por la red, no se intenta ninguna vinculación', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertar(sqlite, 1, '04110000000001', { deletedAt: '2026-12-07T11:00:00.000Z' });
    insertar(sqlite, 2, '04110000000002');
    const remote = remoto({ liberar: { [id(1)]: { message: 'Network request failed' } } });

    const resultado = await syncPulseras(ANA, { local, remote, now: () => AHORA });

    assert.deepEqual(remote.llamadas, [`liberar:${id(1)}:2026-12-07T11:00:00.000Z`]);
    assert.equal(resultado.pendientes, 2);
    assert.deepEqual(estado(sqlite).map((fila) => fila.sync_status), ['pending', 'pending']);
  });
});

test('una liberación rechazada por RLS se da por subida para no bloquear la cola', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertar(sqlite, 1, '04110000000001', { deletedAt: '2026-12-07T11:00:00.000Z' });
    insertar(sqlite, 2, '04110000000002');
    const remote = remoto({ liberar: { [id(1)]: { code: '42501', message: 'rls' } } });
    const avisos = console.warn;
    console.warn = () => {};
    try {
      const resultado = await syncPulseras(ANA, { local, remote, now: () => AHORA });
      assert.deepEqual(resultado, { subidas: 1, rechazadas: [], pendientes: 0 });
    } finally {
      console.warn = avisos;
    }
    assert.deepEqual(estado(sqlite).map((fila) => fila.rechazo), [null, null]);
  });
});
