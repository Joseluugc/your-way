import type { SQLiteDatabase } from 'expo-sqlite';

interface EventMemberCountRow {
  miembros_activos: number;
}

export async function getCachedActiveMemberCount(
  db: SQLiteDatabase,
  eventId: string,
): Promise<number | null> {
  const row = await db.getFirstAsync<EventMemberCountRow>(
    'SELECT miembros_activos FROM evento_miembros_resumen_local WHERE evento_id = ?',
    eventId,
  );
  return row?.miembros_activos ?? null;
}

export async function cacheActiveMemberCount(
  db: SQLiteDatabase,
  eventId: string,
  activeMemberCount: number,
): Promise<void> {
  if (!Number.isSafeInteger(activeMemberCount) || activeMemberCount < 0) {
    throw new Error('El recuento de miembros activos no es válido.');
  }

  await db.runAsync(
    `INSERT INTO evento_miembros_resumen_local (evento_id, miembros_activos, actualizado_at)
     VALUES (?, ?, ?)
     ON CONFLICT(evento_id) DO UPDATE SET
       miembros_activos = excluded.miembros_activos,
       actualizado_at = excluded.actualizado_at`,
    eventId,
    activeMemberCount,
    new Date().toISOString(),
  );
}
