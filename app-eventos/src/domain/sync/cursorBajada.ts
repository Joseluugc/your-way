/**
 * Cursor de una bajada incremental guardado en `local_sync_state` (Spec 15).
 * TypeScript puro: no depende de React Native ni de Expo.
 *
 * Es la última fila aplicada, `(updated_at, id)`: la siguiente página pide las filas posteriores
 * en ese orden. Con solo `updated_at` se perderían filas al cortar una página entre varias con la
 * misma hora (un `UPDATE` de varias filas en una transacción les da el mismo `now()`).
 */

export interface CursorBajada {
  updatedAt: string;
  id: string;
}

const SEPARADOR = '|';

/** Texto que se guarda en `local_sync_state.last_synced_at`. */
export function serializarCursor(cursor: CursorBajada): string {
  return `${cursor.updatedAt}${SEPARADOR}${cursor.id}`;
}

/** Cursor guardado, o `null` si no hay ninguno o no se entiende (se vuelve a bajar todo). */
export function leerCursor(valor: string | null): CursorBajada | null {
  if (!valor) return null;
  const corte = valor.lastIndexOf(SEPARADOR);
  if (corte <= 0 || corte === valor.length - 1) return null;
  return { updatedAt: valor.slice(0, corte), id: valor.slice(corte + 1) };
}

/** Scope de `local_sync_state` de las pulseras de un evento. */
export const scopePulseras = (eventoId: string): string => `nfc_tags:${eventoId}`;

/** Scope de `local_sync_state` de los leads propios de un evento (Spec 15, US-15.5). */
export const scopeLeads = (eventoId: string): string => `leads:${eventoId}`;

/** Scope de `local_sync_state` de las entradas y salidas de un evento (Spec 05, US-5.2). */
export const scopeAccesos = (eventoId: string): string => `access_logs:${eventoId}`;

/** PostgREST o Postgres: la tabla o la columna remota aún no existen (migración sin aplicar). */
const ESQUEMA_REMOTO_AUSENTE = new Set(['PGRST204', 'PGRST205', '42P01', '42703']);

/** PostgREST o Postgres: la RPC remota aún no existe. */
const RPC_AUSENTE = new Set(['PGRST202', '42883']);

export function faltaEsquemaRemoto(code: string | undefined): boolean {
  return code !== undefined && ESQUEMA_REMOTO_AUSENTE.has(code);
}

export function faltaRpcRemota(code: string | undefined): boolean {
  return code !== undefined && RPC_AUSENTE.has(code);
}

/** Error de PostgREST: `code` es el SQLSTATE de Postgres (vacío si falló la red). */
export interface ErrorRemotoSync {
  code?: string;
  message: string;
}

/** Una página remota ordenada por `(updated_at, id)`, o el error que la impidió. */
export type PaginaRemota<T> = { filas: T[]; error: null } | { filas: null; error: ErrorRemotoSync };

export interface FilaConCursor {
  id: string;
  updatedAt: string;
}

export interface BajadaPorPaginas<T extends FilaConCursor> {
  /** Cursor guardado (sin interpretar), o `null` para bajar todo. */
  cursor: string | null;
  limite: number;
  pagina(desde: CursorBajada | null, limite: number): Promise<PaginaRemota<T>>;
  /** Aplica la página y guarda el cursor nuevo, en una transacción. */
  aplicar(filas: T[], cursor: string): Promise<void>;
}

export interface ResultadoBajada {
  /** Filas aplicadas en local. */
  filas: number;
  /** Error que detuvo la bajada (las páginas anteriores ya quedaron aplicadas). */
  error: ErrorRemotoSync | null;
}

/**
 * Baja página a página desde el cursor. Cada página se aplica junto con su cursor, así que un
 * fallo a mitad no pierde lo ya aplicado ni salta filas: la siguiente vez sigue desde ahí.
 */
export async function bajarPorPaginas<T extends FilaConCursor>(
  bajada: BajadaPorPaginas<T>,
): Promise<ResultadoBajada> {
  let desde = leerCursor(bajada.cursor);
  let filas = 0;
  for (;;) {
    const pagina = await bajada.pagina(desde, bajada.limite);
    if (pagina.error) return { filas, error: pagina.error };
    if (pagina.filas.length === 0) return { filas, error: null };
    const ultima = pagina.filas[pagina.filas.length - 1];
    desde = { updatedAt: ultima.updatedAt, id: ultima.id };
    await bajada.aplicar(pagina.filas, serializarCursor(desde));
    filas += pagina.filas.length;
    if (pagina.filas.length < bajada.limite) return { filas, error: null };
  }
}
