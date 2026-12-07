import type { SQLiteDatabase } from 'expo-sqlite';

/** Valor guardado en `local_sync_state` para `scope`, o `null` si aún no se ha bajado nada. */
export async function leerCursorGuardado(db: SQLiteDatabase, scope: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ last_synced_at: string | null }>(
    'SELECT last_synced_at FROM local_sync_state WHERE scope = ?',
    scope,
  );
  return row?.last_synced_at ?? null;
}

/** Guarda el cursor de `scope`. Llamar dentro de la transacción que aplica la página. */
export async function guardarCursor(db: SQLiteDatabase, scope: string, valor: string): Promise<void> {
  await db.runAsync(
    `INSERT INTO local_sync_state (scope, last_synced_at) VALUES (?, ?)
     ON CONFLICT(scope) DO UPDATE SET last_synced_at = excluded.last_synced_at`,
    scope,
    valor,
  );
}
