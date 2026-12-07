import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { PulseraRepository } from '../src/database/PulseraRepository.ts';
import { bajarPulseras, motivoRechazo, syncPulseras } from '../src/domain/nfc/syncPulseras.ts';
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

// ── Bajada de las pulseras del evento (US-15.7) ─────────────────────────

const BETO = 'f1510000-0000-4000-8000-000000000103';
const CARMEN = 'f1510000-0000-4000-8000-000000000104';

/** Remoto falso de la bajada: filtra por evento y cursor `(updated_at, id)` como PostgREST. */
function servidor(filas, { errorEn } = {}) {
  const peticiones = [];
  return {
    peticiones,
    async paginaDelEvento(eventoId, desde, limite) {
      peticiones.push(desde);
      if (errorEn && errorEn.peticion === peticiones.length) return { filas: null, error: errorEn.error };
      const clave = (f) => `${f.updatedAt}|${f.id}`;
      const pagina = filas
        .filter((f) => f.eventoId === eventoId)
        .filter((f) => !desde || clave(f) > `${desde.updatedAt}|${desde.id}`)
        .sort((a, b) => (clave(a) < clave(b) ? -1 : 1))
        .slice(0, limite);
      return { filas: pagina, error: null };
    },
  };
}

const remota = (n, uid, userId, updatedAt, deletedAt = null) => ({
  id: id(n),
  uid,
  type: 'USER_WRISTBAND',
  userId,
  standId: null,
  eventoId: EVENTO,
  createdAt: '2026-12-07T09:00:00.000Z',
  updatedAt,
  deletedAt,
});

const filasLocales = (sqlite) =>
  sqlite
    .prepare('SELECT id, uid, user_id, deleted_at, sync_status, rechazo FROM nfc_tags WHERE evento_id = ? ORDER BY id')
    .all(EVENTO)
    .map((fila) => ({ ...fila }));

const cursorGuardado = (sqlite) =>
  sqlite.prepare('SELECT last_synced_at FROM local_sync_state WHERE scope = ?').get(`nfc_tags:${EVENTO}`)
    ?.last_synced_at ?? null;

test('bajada: pagina por (updated_at, id), guarda el cursor y la siguiente solo pide lo nuevo', async () => {
  await conBase(async ({ sqlite, local }) => {
    // Dos filas con la misma hora en el corte de página: ninguna se pierde.
    const filas = [
      remota(11, '04:B1:00:00:00:01', BETO, '2026-12-07T10:00:00.000000+00:00'),
      remota(12, '04B100000002', CARMEN, '2026-12-07T10:00:01.000000+00:00'),
      remota(13, '04B100000003', OTRA_CUENTA, '2026-12-07T10:00:01.000000+00:00'),
    ];
    const remote = servidor(filas);

    const resultado = await bajarPulseras(EVENTO, { local, remote, now: () => AHORA, limite: 2 });

    assert.deepEqual(resultado, { bajadas: 3, anuladas: [], omitida: false });
    assert.deepEqual(remote.peticiones, [
      null,
      { updatedAt: '2026-12-07T10:00:01.000000+00:00', id: id(12) },
    ]);
    assert.deepEqual(
      filasLocales(sqlite).map((f) => [f.uid, f.user_id, f.sync_status]),
      [
        ['04B100000001', BETO, 'synced'],
        ['04B100000002', CARMEN, 'synced'],
        ['04B100000003', OTRA_CUENTA, 'synced'],
      ],
      'se guardan con el UID normalizado',
    );
    assert.equal(cursorGuardado(sqlite), `2026-12-07T10:00:01.000000+00:00|${id(13)}`);

    filas.push(remota(11, '04B100000001', BETO, '2026-12-07T11:00:00.000000+00:00', '2026-12-07T11:00:00.000000+00:00'));
    filas.shift();
    const otra = servidor(filas);
    const segunda = await bajarPulseras(EVENTO, { local, remote: otra, now: () => AHORA, limite: 2 });

    assert.deepEqual(otra.peticiones[0], { updatedAt: '2026-12-07T10:00:01.000000+00:00', id: id(13) });
    assert.equal(segunda.bajadas, 1, 'solo la liberación posterior al cursor');
    assert.equal(filasLocales(sqlite)[0].deleted_at, '2026-12-07T11:00:00.000000+00:00');
  });
});

test('bajada: una pulsera liberada y vinculada de nuevo en la misma página no choca con el índice', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertar(sqlite, 21, '04B100000009', { userId: BETO, sync: 'synced' });
    const remote = servidor([
      // La nueva va antes en el orden remoto que la liberación de la anterior.
      remota(22, '04B100000009', CARMEN, '2026-12-07T10:00:00.000000+00:00'),
      remota(21, '04B100000009', BETO, '2026-12-07T10:00:00.000000+00:00', '2026-12-07T09:59:00.000000+00:00'),
    ]);

    await bajarPulseras(EVENTO, { local, remote, now: () => AHORA });

    assert.deepEqual(
      filasLocales(sqlite).map((f) => [f.user_id, f.deleted_at === null]),
      [
        [BETO, false],
        [CARMEN, true],
      ],
    );
  });
});

test('bajada: no pisa una liberación propia pendiente de subir', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertar(sqlite, 31, '04B100000031', { deletedAt: '2026-12-07T11:30:00.000Z', sync: 'pending' });
    const remote = servidor([remota(31, '04B100000031', ANA, '2026-12-07T10:00:00.000000+00:00')]);

    await bajarPulseras(EVENTO, { local, remote, now: () => AHORA });

    assert.deepEqual(filasLocales(sqlite), [
      {
        id: id(31),
        uid: '04B100000031',
        user_id: ANA,
        deleted_at: '2026-12-07T11:30:00.000Z',
        sync_status: 'pending',
        rechazo: null,
      },
    ]);
  });
});

test('bajada: si el UID ya es de otra persona en el servidor, anula la vinculación propia pendiente', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertar(sqlite, 41, '04B100000041');
    const remote = servidor([remota(42, '04:b1:00:00:00:41', BETO, '2026-12-07T10:00:00.000000+00:00')]);

    const resultado = await bajarPulseras(EVENTO, { local, remote, now: () => AHORA });

    assert.deepEqual(resultado.anuladas, [{ id: id(41), motivo: 'PULSERA_DE_OTRO' }]);
    const ultima = await local.ultimaPulsera(ANA, EVENTO);
    assert.equal(ultima.rechazo, 'PULSERA_DE_OTRO', '«Mi pulsera» avisa del rechazo');
    assert.equal(ultima.deletedAt, AHORA.toISOString());
    assert.equal(ultima.syncStatus, 'synced', 'ya no se intenta subir');
    assert.equal(await local.pulseraActiva(ANA, EVENTO), null);
  });
});

test('bajada: retira la pulsera sincronizada anterior del mismo miembro aunque no llegue su liberación', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertar(sqlite, 51, '04B100000051', { userId: BETO, sync: 'synced' });
    const remote = servidor([remota(52, '04B100000052', BETO, '2026-12-07T10:00:00.000000+00:00')]);

    await bajarPulseras(EVENTO, { local, remote, now: () => AHORA });

    const activas = filasLocales(sqlite).filter((f) => f.deleted_at === null);
    assert.deepEqual(activas.map((f) => f.id), [id(52)]);
  });
});

test('bajada: un fallo a mitad conserva lo aplicado; sin el esquema remoto se omite', async () => {
  await conBase(async ({ sqlite, local }) => {
    const filas = [
      remota(61, '04B100000061', BETO, '2026-12-07T10:00:00.000000+00:00'),
      remota(62, '04B100000062', CARMEN, '2026-12-07T10:00:01.000000+00:00'),
    ];
    const remote = servidor(filas, { errorEn: { peticion: 2, error: { message: 'Network request failed' } } });

    await assert.rejects(
      bajarPulseras(EVENTO, { local, remote, now: () => AHORA, limite: 1 }),
      /No se pudieron bajar las pulseras/,
    );
    assert.equal(filasLocales(sqlite).length, 1);
    assert.equal(cursorGuardado(sqlite), `2026-12-07T10:00:00.000000+00:00|${id(61)}`);

    const sinColumna = servidor(filas, {
      errorEn: { peticion: 1, error: { code: '42703', message: 'column nfc_tags.evento_id does not exist' } },
    });
    const resultado = await bajarPulseras(EVENTO, { local, remote: sinColumna, now: () => AHORA });
    assert.deepEqual(resultado, { bajadas: 0, anuladas: [], omitida: true });
  });
});
