import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { getEventosCursor, setEventosCursor } from '../src/database/eventQueries.ts';
import { CLAVE_ULTIMO_USUARIO, prepararSincronizacionDelUsuario } from '../src/database/syncOwner.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// US-07.2: al entrar otra cuenta en el mismo dispositivo, la bajada vuelve a ser completa.

const ELENA = '11111111-0000-4000-8000-000000000001';
const IRENE = '11111111-0000-4000-8000-000000000002';

function almacen(inicial = {}) {
  const mapa = new Map(Object.entries(inicial));
  return { mapa, getItem: (clave) => mapa.get(clave) ?? null, setItem: (clave, valor) => void mapa.set(clave, valor) };
}

async function conBase(prueba) {
  const temp = createTempDatabase('your-way-sync-owner-');
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = false;
  try {
    await initializeAppDatabase(temp.database);
    temp.sqlite.exec(`
      INSERT INTO local_sync_state (scope, last_synced_at) VALUES
        ('map', '2026-12-05T10:00:00Z'),
        ('gamification_ranking:e1', '2026-12-05T10:00:00Z');
    `);
    await setEventosCursor(temp.database, '2026-12-05T10:00:00Z');
    await prueba(temp);
  } finally {
    globalThis.__DEV__ = wasDev;
    temp.cleanup();
  }
}

const scopes = (sqlite) => sqlite.prepare('SELECT scope FROM local_sync_state ORDER BY scope').all().map((r) => r.scope);

test('[US-07.2] otro usuario olvida todos los cursores y se guarda como último', async () => {
  await conBase(async ({ sqlite, database }) => {
    const claves = almacen({ [CLAVE_ULTIMO_USUARIO]: ELENA });

    assert.equal(await prepararSincronizacionDelUsuario(database, IRENE, claves), true);

    assert.deepEqual(scopes(sqlite), []);
    assert.equal(await getEventosCursor(database), null);
    assert.equal(claves.mapa.get(CLAVE_ULTIMO_USUARIO), IRENE);
  });
});

test('[US-07.2] el mismo usuario conserva los cursores', async () => {
  await conBase(async ({ sqlite, database }) => {
    const claves = almacen({ [CLAVE_ULTIMO_USUARIO]: ELENA });

    assert.equal(await prepararSincronizacionDelUsuario(database, ELENA, claves), false);

    assert.deepEqual(scopes(sqlite), ['eventos', 'gamification_ranking:e1', 'map']);
  });
});

test('[US-07.2] sin último usuario guardado (instalación anterior) olvida los cursores', async () => {
  await conBase(async ({ sqlite, database }) => {
    assert.equal(await prepararSincronizacionDelUsuario(database, ELENA, almacen()), true);
    assert.deepEqual(scopes(sqlite), []);
  });
});

test('[US-07.2] no borra filas pendientes de subir', async () => {
  await conBase(async ({ sqlite, database }) => {
    sqlite.exec(`
      INSERT INTO eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, updated_at, sync_status)
        VALUES ('e-pend', 'Pendiente', '2026-12-01T10:00:00Z', '2026-12-01T12:00:00Z', 'Sala',
                '2026-12-01T10:00:00Z', 'pending');
    `);

    await prepararSincronizacionDelUsuario(database, IRENE, almacen({ [CLAVE_ULTIMO_USUARIO]: ELENA }));

    const fila = sqlite.prepare("SELECT sync_status FROM eventos WHERE id = 'e-pend'").get();
    assert.equal(fila.sync_status, 'pending');
  });
});
