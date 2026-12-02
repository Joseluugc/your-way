import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

/** SQL de la Spec 09b tal como se publicó (#73, `user_version` 9), antes de TASK-26. */
const SPEC09_PUBLICADA = `
  ALTER TABLE eventos ADD COLUMN codigo TEXT;
  ALTER TABLE eventos ADD COLUMN codigo_staff TEXT;
  ALTER TABLE eventos ADD COLUMN organizador_id TEXT;
  ALTER TABLE eventos ADD COLUMN finalizado_at TEXT;
  DELETE FROM local_sync_state WHERE scope = 'eventos';
  PRAGMA user_version = 9;
`;

function columnas(sqlite, tabla) {
  return sqlite.prepare(`PRAGMA table_info(${tabla})`).all().map((columna) => columna.name);
}

function version(sqlite) {
  return sqlite.prepare('PRAGMA user_version').get().user_version;
}

test('una BD en versión 9 con la Spec 09b recibe la migración de salas y no repite la de códigos', async () => {
  const temp = createTempDatabase('your-way-orden-spec09-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database, 8);
    temp.sqlite.exec(SPEC09_PUBLICADA);

    await runMigrations(temp.database);

    assert.ok(version(temp.sqlite) >= 10);
    assert.ok(columnas(temp.sqlite, 'zones').includes('evento_id'));
    assert.ok(columnas(temp.sqlite, 'zones').includes('map_x'));
    assert.ok(columnas(temp.sqlite, 'eventos').includes('codigo'));
  } finally {
    temp.cleanup();
  }
});

test('una BD en versión 9 con la migración de salas aplica la de códigos con normalidad', async () => {
  const temp = createTempDatabase('your-way-orden-salas-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database, 9);

    await runMigrations(temp.database);

    assert.ok(version(temp.sqlite) >= 10);
    assert.ok(columnas(temp.sqlite, 'eventos').includes('codigo'));
    assert.ok(columnas(temp.sqlite, 'zones').includes('evento_id'));
  } finally {
    temp.cleanup();
  }
});
