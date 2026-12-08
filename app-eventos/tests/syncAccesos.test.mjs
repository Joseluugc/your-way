import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { AccessLogRepository } from '../src/database/AccessLogRepository.ts';
import { MapRepository } from '../src/database/MapRepository.ts';
import { calculateZoneOccupancy } from '../src/domain/map/calculateZoneOccupancy.ts';
import { decisionSubidaAcceso, syncAccesos } from '../src/domain/b2b/syncAccesos.ts';
import { horaAccesoUtc } from '../src/domain/b2b/accessLog.ts';
import { leerCursor } from '../src/domain/sync/cursorBajada.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 05 (US-5.2): subida de las entradas y salidas de las puertas y bajada de las de otros
// móviles con la persona, para que «ya está dentro» cuente lo registrado en cualquier puerta.

const EVENTO = 'f0520000-0000-4000-8000-000000000001';
const OTRO_EVENTO = 'f0520000-0000-4000-8000-000000000002';
const SALA = 'f0520000-0000-4000-8000-000000000011';
const SALA_OTRO = 'f0520000-0000-4000-8000-000000000012';
const ANA = 'f0520000-0000-4000-8000-000000000101';
const BETO = 'f0520000-0000-4000-8000-000000000102';
const AHORA = new Date('2026-12-08T12:00:00.000Z');
const id = (n) => `f0520000-0000-4000-8000-${String(1000 + n).padStart(12, '0')}`;

async function conBase(prueba) {
  const temp = createTempDatabase('your-way-sync-accesos-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database);
    temp.sqlite.exec(`
      DELETE FROM access_logs;
      INSERT INTO eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, updated_at, sync_status) VALUES
        ('${EVENTO}', 'Evento', '2026-12-08T09:00:00Z', '2026-12-08T20:00:00Z', 'Sala', '2026-12-08T09:00:00Z', 'synced'),
        ('${OTRO_EVENTO}', 'Otro', '2026-12-08T09:00:00Z', '2026-12-08T20:00:00Z', 'Sala', '2026-12-08T09:00:00Z', 'synced');
      INSERT INTO zones (id, name, max_capacity, required_role, evento_id) VALUES
        ('${SALA}', 'Sala', 100, NULL, '${EVENTO}'),
        ('${SALA_OTRO}', 'Sala otro', 100, NULL, '${OTRO_EVENTO}');
      INSERT INTO users (id, name, email, role, evento_id) VALUES
        ('${ANA}', 'Ana', 'ana-accesos@t.com', 'ATTENDEE', '${EVENTO}');
    `);
    await prueba({ ...temp, local: new AccessLogRepository(temp.database) });
  } finally {
    temp.cleanup();
  }
}

function insertarAcceso(sqlite, n, { zona = SALA, user = ANA, action = 'ENTRY', sync = 'pending' } = {}) {
  const hora = `2026-12-08T10:00:${String(n % 60).padStart(2, '0')}.000Z`;
  sqlite
    .prepare(
      `INSERT INTO access_logs (id, user_id, zone_id, action, timestamp, updated_at, sync_status)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id(n), user, zona, action, hora, hora, sync);
}

function remotoFalso({ errores = {}, paginas = [] } = {}) {
  const insertados = [];
  const llamadas = [];
  return {
    insertados,
    llamadas,
    async insertar(acceso) {
      const error = errores[acceso.id] ?? null;
      if (!error) insertados.push(acceso);
      return error;
    },
    async paginaDelEvento(eventoId, desde, limite) {
      llamadas.push({ eventoId, desde, limite });
      const pagina = paginas.shift();
      if (pagina?.error) return { filas: null, error: pagina.error };
      return { filas: pagina ?? [], error: null };
    },
  };
}

const remota = (n, { user = BETO, zona = SALA, action = 'ENTRY', hora = '2026-12-08T11:00:00.000Z' } = {}) => ({
  id: id(n),
  userId: user,
  zoneId: zona,
  action,
  timestamp: hora,
  updatedAt: `2026-12-08T11:00:${String(n % 60).padStart(2, '0')}.000000+00:00`,
});

test('decisionSubidaAcceso descarta lo que la RLS o un CHECK nunca aceptarán', () => {
  assert.equal(decisionSubidaAcceso({ code: '42501', message: 'rls' }), 'DESCARTAR');
  assert.equal(decisionSubidaAcceso({ code: '23514', message: 'check' }), 'DESCARTAR');
  assert.equal(decisionSubidaAcceso({ code: '23503', message: 'fk' }), 'REINTENTAR');
  assert.equal(decisionSubidaAcceso({ message: 'sin red' }), 'REINTENTAR');
});

test('sube solo los pendientes del evento y los marca sincronizados', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertarAcceso(sqlite, 1);
    insertarAcceso(sqlite, 2, { action: 'EXIT' });
    insertarAcceso(sqlite, 3, { zona: SALA_OTRO });
    insertarAcceso(sqlite, 4, { sync: 'synced' });
    const remote = remotoFalso();

    const resultado = await syncAccesos(EVENTO, { local, remote, now: () => AHORA });

    assert.deepEqual(remote.insertados.map((a) => a.id), [id(1), id(2)]);
    assert.deepEqual({ ...remote.insertados[0] }, {
      id: id(1),
      userId: ANA,
      zoneId: SALA,
      action: 'ENTRY',
      timestamp: '2026-12-08T10:00:01.000Z',
    });
    assert.equal(resultado.subidos, 2);
    assert.equal(resultado.pendientes, 0);
    const estados = sqlite.prepare('SELECT id, sync_status FROM access_logs ORDER BY id').all();
    assert.deepEqual(
      estados.map((fila) => fila.sync_status),
      ['synced', 'synced', 'pending', 'synced'],
    );
  });
});

test('un rechazo de la RLS se descarta y no cuenta para «ya está dentro»', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertarAcceso(sqlite, 1);
    const remote = remotoFalso({ errores: { [id(1)]: { code: '42501', message: 'rls' } } });

    const resultado = await syncAccesos(EVENTO, { local, remote, now: () => AHORA });

    assert.equal(resultado.descartados, 1);
    const fila = sqlite.prepare('SELECT deleted_at, sync_status FROM access_logs WHERE id = ?').get(id(1));
    assert.equal(fila.deleted_at, AHORA.toISOString());
    assert.equal(fila.sync_status, 'synced');
    // La entrada descartada no existe para el servidor: se puede volver a registrar.
    await local.registerEntry(ANA, SALA);
  });
});

test('sin red se detiene la subida, deja los pendientes y no baja nada', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertarAcceso(sqlite, 1);
    insertarAcceso(sqlite, 2, { action: 'EXIT' });
    const remote = remotoFalso({ errores: { [id(1)]: { message: 'Network request failed' } } });

    const resultado = await syncAccesos(EVENTO, { local, remote, now: () => AHORA });

    assert.equal(resultado.pendientes, 2);
    assert.equal(remote.insertados.length, 0);
    assert.equal(remote.llamadas.length, 0);
  });
});

test('un 23503 sigue pendiente sin bloquear los demás', async () => {
  await conBase(async ({ sqlite, local }) => {
    insertarAcceso(sqlite, 1);
    insertarAcceso(sqlite, 2, { action: 'EXIT' });
    const remote = remotoFalso({ errores: { [id(1)]: { code: '23503', message: 'fk' } } });

    const resultado = await syncAccesos(EVENTO, { local, remote, now: () => AHORA });

    assert.equal(resultado.subidos, 1);
    assert.equal(resultado.pendientes, 1);
  });
});

test('baja los accesos de otras puertas con la persona y guarda el cursor', async () => {
  await conBase(async ({ sqlite, local }) => {
    const remote = remotoFalso({ paginas: [[remota(1, { user: ANA }), remota(2)]] });

    const resultado = await syncAccesos(EVENTO, { local, remote, now: () => AHORA, limite: 5 });

    assert.equal(resultado.bajados, 2);
    const filas = sqlite.prepare('SELECT id, user_id, sync_status FROM access_logs ORDER BY id').all();
    // Beto no está en el `users` local: el registro se guarda sin persona.
    assert.deepEqual(filas.map((f) => [f.user_id, f.sync_status]), [[ANA, 'synced'], [null, 'synced']]);
    const cursor = leerCursor(
      sqlite.prepare('SELECT last_synced_at FROM local_sync_state WHERE scope = ?').get(`access_logs:${EVENTO}`)
        .last_synced_at,
    );
    assert.deepEqual(cursor, { updatedAt: remota(2).updatedAt, id: id(2) });

    // La entrada de Ana registrada en otra puerta impide una segunda entrada en este móvil.
    await assert.rejects(() => local.registerEntry(ANA, SALA), { name: 'AccessSequenceError' });
    await local.registerExit(ANA, SALA);
  });
});

test('la siguiente sincronización pide la bajada desde el cursor guardado', async () => {
  await conBase(async ({ local }) => {
    await syncAccesos(EVENTO, {
      local,
      remote: remotoFalso({ paginas: [[remota(1)]] }),
      now: () => AHORA,
      limite: 5,
    });
    const remote = remotoFalso();

    await syncAccesos(EVENTO, { local, remote, now: () => AHORA, limite: 5 });

    assert.deepEqual(remote.llamadas[0].desde, { updatedAt: remota(1).updatedAt, id: id(1) });
  });
});

test('el snapshot del mapa (sin persona) no borra la persona de un acceso ya bajado', async () => {
  await conBase(async ({ sqlite, local }) => {
    await syncAccesos(EVENTO, {
      local,
      remote: remotoFalso({ paginas: [[remota(1, { user: ANA })]] }),
      now: () => AHORA,
    });
    await local.aplicarAccesosRemotos([{ ...remota(1, { user: ANA }), userId: null }], 'x', 'c|1');

    assert.equal(sqlite.prepare('SELECT user_id FROM access_logs WHERE id = ?').get(id(1)).user_id, ANA);
  });
});

test('si el servidor no tiene la RPC se omite la bajada sin fallar', async () => {
  await conBase(async ({ local }) => {
    const remote = remotoFalso({ paginas: [{ error: { code: 'PGRST202', message: 'no existe' } }] });

    const resultado = await syncAccesos(EVENTO, { local, remote, now: () => AHORA });

    assert.equal(resultado.omitidaBajada, true);
  });
});

test('horaAccesoUtc lee en UTC las horas sin zona de SQLite y del servidor', () => {
  assert.equal(horaAccesoUtc('2026-12-08 10:00:00'), '2026-12-08T10:00:00Z');
  assert.equal(horaAccesoUtc('2026-12-08T10:00:00'), '2026-12-08T10:00:00Z');
  assert.equal(horaAccesoUtc('2026-12-08T10:00:00.123456'), '2026-12-08T10:00:00.123456Z');
  assert.equal(horaAccesoUtc('2026-12-08T10:00:00.000Z'), '2026-12-08T10:00:00.000Z');
  assert.equal(horaAccesoUtc('2026-12-08T10:00:00+01:00'), '2026-12-08T10:00:00+01:00');
});

test('el aforo del mapa cuenta entradas y salidas y no los registros descartados', async () => {
  await conBase(async ({ sqlite, database, local }) => {
    insertarAcceso(sqlite, 1);
    insertarAcceso(sqlite, 2, { user: null });
    insertarAcceso(sqlite, 3, { user: null, action: 'EXIT' });
    insertarAcceso(sqlite, 4, { user: null });
    await local.descartar(id(4), AHORA.toISOString());

    const logs = await new MapRepository(database).getAccessLogs();
    const sala = { id: SALA, name: 'Sala', max_capacity: 100, required_role: null };

    // Dos entradas y una salida: una persona dentro; la entrada descartada no cuenta.
    assert.equal(calculateZoneOccupancy(sala, logs).current_capacity, 1);
  });
});
