import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeDatabase, runMigrations } from '../src/database/initializeDatabase.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 17 (`user_version` 29): un reto activo por estand y tipo, y logro «Invitado VIP» retirado.

const VIP = 'd8000000-0000-4000-8000-000000000002';

test('migración de la Spec 17 (user_version 29): índice por estand y tipo y logro VIP borrado', async () => {
  const temp = createTempDatabase('your-way-migracion-spec17-');
  try {
    await initializeDatabase(temp.database);
    await runMigrations(temp.database, 28);
    temp.sqlite
      .prepare(
        `INSERT OR REPLACE INTO event_achievements (id, evento_id, stand_id, zone_id, nombre, descripcion, updated_at)
         VALUES (?, 'e1', NULL, 'z1', 'Invitado VIP', 'Entra en la Zona VIP & Lounge.', 't')`,
      )
      .run(VIP);

    await runMigrations(temp.database);

    const indices = temp.sqlite
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'stand_retos'`)
      .all()
      .map((row) => row.name);
    assert.ok(indices.includes('idx_stand_retos_stand_tipo'));
    assert.ok(!indices.includes('idx_stand_retos_stand_activo'));

    const vip = temp.sqlite.prepare('SELECT deleted_at FROM event_achievements WHERE id = ?').get(VIP);
    assert.notEqual(vip.deleted_at, null);
  } finally {
    temp.cleanup();
  }
});
