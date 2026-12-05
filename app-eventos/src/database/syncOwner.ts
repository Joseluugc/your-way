import type { SQLiteDatabase } from 'expo-sqlite';

/** Clave del `localStorage` de expo-sqlite con el id del último usuario que inició sesión aquí. */
export const CLAVE_ULTIMO_USUARIO = 'yourway:ultimo-usuario';

/** Lo que se usa del `localStorage` (en los tests, un `Map`). */
export interface AlmacenClaves {
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
}

/**
 * Prepara la base local para el usuario que acaba de iniciar sesión. Los cursores de
 * `local_sync_state` (eventos, mapa, ranking) son del dispositivo, no del usuario: si el anterior
 * los avanzó, las filas que solo ve el nuevo por RLS con un `updated_at` anterior no se bajarían
 * nunca. Si el usuario cambia, se olvidan todos para que la siguiente sincronización baje todo.
 * No borra filas: las pendientes de subir se conservan. Devuelve `true` si ha olvidado los cursores.
 */
export async function prepararSincronizacionDelUsuario(
  db: SQLiteDatabase,
  userId: string,
  almacen: AlmacenClaves,
): Promise<boolean> {
  if (almacen.getItem(CLAVE_ULTIMO_USUARIO) === userId) return false;
  // Primero se borran los cursores: si la app se cierra antes de guardar el usuario, se repite.
  await db.runAsync('DELETE FROM local_sync_state');
  almacen.setItem(CLAVE_ULTIMO_USUARIO, userId);
  return true;
}
