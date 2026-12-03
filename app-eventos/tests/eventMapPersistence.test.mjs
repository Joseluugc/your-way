import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyRemoteEventos,
  getEventos,
  insertEvent,
  markEventoSynced,
} from '../src/database/eventQueries.ts';
import { initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { createTempDatabase, openDatabase } from './sqliteHarness.mjs';

const EVENTO = {
  id: 'a0000000-0000-4000-8000-000000000001',
  titulo: 'Evento offline',
  fecha_inicio: '2026-11-20T10:00:00.000Z',
  fecha_fin: '2026-11-20T11:00:00.000Z',
  ubicacion: 'Sala 1',
  descripcion: null,
  codigo: 'ABC234',
  codigo_staff: 'XYZ789',
  organizador_id: 'b0000000-0000-4000-8000-000000000001',
  aforo_global: 500,
};
const IMAGEN = {
  uri: 'file:///cache/seleccion.png',
  mimeType: 'image/png',
  sizeBytes: 1024,
};

async function createReadyDatabase() {
  const temp = createTempDatabase('your-way-event-map-');
  await initializeDatabase(temp.database);
  await runMigrations(temp.database);
  temp.sqlite.exec('DELETE FROM stands; DELETE FROM eventos;');
  return temp;
}

test('guarda localmente un evento sin plano con aforo explícito y estados consistentes', async () => {
  const temp = await createReadyDatabase();
  try {
    await insertEvent(temp.database, EVENTO);
    const [event] = await getEventos(temp.database);
    assert.equal(event.aforo_global, 500);
    assert.equal(event.aforo_configurado, 1);
    assert.equal(event.abierto_at, null);
    assert.equal(event.sync_status, 'pending');
    assert.equal(event.mapa_path, null);
    assert.equal(event.mapa_local_uri, null);
    assert.equal(event.mapa_sync_status, 'none');
  } finally {
    temp.cleanup();
  }
});

test('la migración local conserva eventos previos y los marca con capacidad placeholder', async () => {
  const temp = createTempDatabase('your-way-event-map-migration-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database, 11);
    temp.sqlite.exec(`
      INSERT INTO eventos (
        id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion,
        updated_at, sync_status
      ) VALUES (
        'a0000000-0000-4000-8000-000000000009',
        'Evento heredado', '2026-11-20T10:00:00.000Z',
        '2026-11-20T11:00:00.000Z', 'Sala', NULL,
        '2026-11-20T09:00:00.000Z', 'pending'
      );
    `);

    await runMigrations(temp.database);

    const evento = temp.sqlite
      .prepare('SELECT aforo_global, aforo_configurado, mapa_path, mapa_local_uri, mapa_sync_status, abierto_at FROM eventos WHERE id = ?')
      .get('a0000000-0000-4000-8000-000000000009');
    assert.deepEqual({ ...evento }, {
      aforo_global: 1,
      aforo_configurado: 0,
      mapa_path: null,
      mapa_local_uri: null,
      mapa_sync_status: 'none',
      abierto_at: '2026-11-20T09:00:00.000Z',
    });
    const zoneColumns = temp.sqlite.prepare('PRAGMA table_info(zones)').all().map(({ name }) => name);
    assert.ok(zoneColumns.includes('area_json'));
    assert.ok(zoneColumns.includes('creado_por'));
    assert.ok(zoneColumns.includes('deleted_at'));
  } finally {
    temp.cleanup();
  }
});

test('copia el plano al almacenamiento persistente y conserva su URI tras reabrir SQLite', async () => {
  const temp = await createReadyDatabase();
  const persistedUri = `file:///documents/mapa-${EVENTO.id}.png`;
  const files = new Set();
  const storage = {
    async copyToDocuments(image, eventId) {
      assert.equal(image.uri, IMAGEN.uri);
      files.add(persistedUri);
      assert.equal(eventId, EVENTO.id);
      return persistedUri;
    },
    async delete(uri) {
      files.delete(uri);
    },
  };
  try {
    await insertEvent(temp.database, EVENTO, IMAGEN, storage);
    const [event] = await getEventos(temp.database);
    assert.equal(event.mapa_local_uri, persistedUri);
    assert.equal(event.mapa_sync_status, 'pending');
    assert.equal(event.sync_status, 'pending');

    temp.sqlite.close();
    const reopened = openDatabase(temp.path);
    try {
      const [restored] = await getEventos(reopened.database);
      assert.equal(restored.mapa_local_uri, persistedUri);
      assert.equal(files.has(restored.mapa_local_uri), true);
    } finally {
      reopened.sqlite.close();
    }
  } finally {
    temp.cleanup();
  }
});

test('mantiene el evento pendiente hasta sincronizar el plano y no pierde su URI local', async () => {
  const temp = await createReadyDatabase();
  const storage = {
    async copyToDocuments() {
      return `file:///documents/mapa-${EVENTO.id}.png`;
    },
    async delete() {},
  };
  try {
    await insertEvent(temp.database, EVENTO, IMAGEN, storage);
    const [created] = await getEventos(temp.database);
    await markEventoSynced(temp.database, EVENTO.id, created.updated_at);
    await applyRemoteEventos(temp.database, [
      {
        ...EVENTO,
        mapa_path: null,
        finalizado_at: null,
        updated_at: '2026-11-20T12:00:00.000Z',
        deleted_at: null,
      },
    ]);

    const [restored] = await getEventos(temp.database);
    assert.equal(restored.mapa_local_uri, `file:///documents/mapa-${EVENTO.id}.png`);
    assert.equal(restored.mapa_sync_status, 'pending');
    assert.equal(restored.sync_status, 'pending');
  } finally {
    temp.cleanup();
  }
});

test('no inserta el evento si falla la copia persistente del plano', async () => {
  const temp = await createReadyDatabase();
  const storage = {
    async copyToDocuments() {
      throw new Error('espacio insuficiente');
    },
    async delete() {},
  };
  try {
    await assert.rejects(insertEvent(temp.database, EVENTO, IMAGEN, storage), /espacio insuficiente/);
    assert.equal(temp.sqlite.prepare('SELECT COUNT(*) AS count FROM eventos').get().count, 0);
  } finally {
    temp.cleanup();
  }
});

test('el repositorio rechaza aforo e imagen inválidos antes de copiar o insertar', async () => {
  const temp = await createReadyDatabase();
  let copyCalls = 0;
  const storage = {
    async copyToDocuments() {
      copyCalls += 1;
      return 'file:///documents/should-not-exist.png';
    },
    async delete() {},
  };
  try {
    await assert.rejects(
      insertEvent(temp.database, { ...EVENTO, aforo_global: 1.5 }, IMAGEN, storage),
      /número entero/,
    );
    await assert.rejects(
      insertEvent(temp.database, EVENTO, { ...IMAGEN, mimeType: 'image/gif' }, storage),
      /JPEG, PNG o WebP/,
    );
    assert.equal(copyCalls, 0);
    assert.equal(temp.sqlite.prepare('SELECT COUNT(*) AS count FROM eventos').get().count, 0);
  } finally {
    temp.cleanup();
  }
});

test('elimina la copia persistente si la transacción SQLite no puede crear el evento', async () => {
  const temp = await createReadyDatabase();
  const uri = 'file:///documents/mapa-duplicado.png';
  const deleted = [];
  const storage = {
    async copyToDocuments() {
      return uri;
    },
    async delete(fileUri) {
      deleted.push(fileUri);
    },
  };
  try {
    await insertEvent(temp.database, EVENTO);
    await assert.rejects(insertEvent(temp.database, EVENTO, IMAGEN, storage));
    assert.deepEqual(deleted, [uri]);
    assert.equal(temp.sqlite.prepare('SELECT COUNT(*) AS count FROM eventos').get().count, 1);
  } finally {
    temp.cleanup();
  }
});
