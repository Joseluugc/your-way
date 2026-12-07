import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * Cola de transacciones por conexión. `withTransactionAsync` de expo-sqlite no es exclusiva:
 * dos flujos concurrentes (p. ej. la sincronización de eventos y la de gamificación) que
 * comparten la conexión mezclan sus `BEGIN`/`COMMIT` y fallan con «cannot start a transaction
 * within a transaction» o «cannot commit - no transaction is active».
 */
const colas = new WeakMap<SQLiteDatabase, Promise<unknown>>();

/**
 * Ejecuta `task` en una transacción, después de que terminen las transacciones que ya estaban
 * en curso o esperando en la misma conexión. No se puede anidar: dentro de `task` no llames a
 * otra función que abra una transacción, porque esperaría a la que la contiene.
 */
export function enTransaccion(db: SQLiteDatabase, task: () => Promise<void>): Promise<void> {
  const anterior = colas.get(db) ?? Promise.resolve();
  const actual = anterior.catch(() => undefined).then(() => db.withTransactionAsync(task));
  colas.set(db, actual);
  return actual;
}
