/**
 * Doble de prueba de `src/lib/supabase` para la cola de sincronización: imita la tabla
 * `eventos` de Supabase en memoria, sin red real.
 *
 * - `online = false`: las consultas fallan como sin conexión (la sesión guardada sigue).
 * - `hasSession = false`: no hay sesión iniciada; `ensureSession` devuelve `false` (Spec 08).
 * - `failNextUpsert()`: la siguiente subida falla (corte de red a mitad de sincronización).
 * - `rejectNextUpsertWith(error)`: la siguiente subida la rechaza Postgres con ese error
 *   (p. ej. `23505` por un código repetido o por un segundo evento activo, Spec 09b).
 * - El "servidor" asigna `updated_at` con su propio reloj, como el trigger de Supabase,
 *   e ignora el que envíe el cliente.
 */
type Row = Record<string, unknown> & { id: string; updated_at: string };
type Result = { data: Row[] | null; error: Error | null };
/** Error de PostgREST: `code` es el SQLSTATE de Postgres. */
export type PostgresError = Error & { code: string };

class FakeEventosRemote {
  online = true;
  hasSession = true;
  authUserId = 'd1000000-0000-4000-8000-000000000011';
  isAdmin = true;
  readonly rows = new Map<string, Row>();
  readonly upserts: Record<string, unknown>[][] = [];
  readonly rpcCalls: { functionName: string; parameters: Record<string, unknown> }[] = [];
  private shouldFailUpsert = false;
  private nextUpsertError: PostgresError | null = null;
  private clock = Date.parse('2026-12-09T09:00:00.000Z');

  reset(): void {
    this.online = true;
    this.hasSession = true;
    this.authUserId = 'd1000000-0000-4000-8000-000000000011';
    this.isAdmin = true;
    this.shouldFailUpsert = false;
    this.nextUpsertError = null;
    this.rows.clear();
    this.upserts.length = 0;
    this.rpcCalls.length = 0;
  }

  failNextUpsert(): void {
    this.shouldFailUpsert = true;
  }

  rejectNextUpsertWith(code: string, message: string): void {
    this.nextUpsertError = Object.assign(new Error(message), { code });
  }

  /** Cambio hecho por otro dispositivo directamente en el servidor. */
  writeFromOtherDevice(row: Record<string, unknown> & { id: string }): void {
    this.rows.set(row.id, { ...row, updated_at: this.tick() });
  }

  upsert(rows: Record<string, unknown>[]): { error: Error | null } {
    if (!this.online) return { error: new Error('Network request failed') };
    if (this.shouldFailUpsert) {
      this.shouldFailUpsert = false;
      return { error: new Error('Network request failed') };
    }

    if (this.nextUpsertError) {
      const error = this.nextUpsertError;
      this.nextUpsertError = null;
      return { error };
    }
    this.upserts.push(rows);
    for (const row of rows) {
      const id = row.id as string;
      this.rows.set(id, { ...this.rows.get(id), ...row, id, updated_at: this.tick() });
    }
    return { error: null };
  }

  rpc(
    functionName: string,
    parameters: Record<string, unknown>,
  ): { data: unknown; error: Error | null } {
    this.rpcCalls.push({ functionName, parameters });
    if (!this.online) return { data: null, error: new Error('Network request failed') };
    return {
      data: { resultado: 'borrado', deleted_at: '2026-12-01T10:00:00.000Z' },
      error: null,
    };
  }

  /** Como PostgREST: devuelve exactamente las columnas pedidas, con `null` si no tienen valor. */
  select(columns: string[], cursor: string | null, limit: number): Result {
    if (!this.online) return { data: null, error: new Error('Network request failed') };
    const data = [...this.rows.values()]
      .filter((row) => cursor === null || row.updated_at > cursor)
      .sort((a, b) => a.updated_at.localeCompare(b.updated_at))
      .slice(0, limit)
      .map((row) => Object.fromEntries(columns.map((column) => [column, row[column] ?? null])) as Row);
    return { data, error: null };
  }

  private tick(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }
}

export const mockEventosRemote = new FakeEventosRemote();

class QueryBuilder implements PromiseLike<Result> {
  private cursor: string | null = null;
  private max = Number.POSITIVE_INFINITY;
  private columns: string[] = [];

  select(columns: string): this {
    this.columns = columns.split(',').map((column) => column.trim());
    return this;
  }

  order(): this {
    return this;
  }

  limit(count: number): this {
    this.max = count;
    return this;
  }

  gt(_column: string, value: string): this {
    this.cursor = value;
    return this;
  }

  upsert(rows: Record<string, unknown>[]): Promise<{ error: Error | null }> {
    return Promise.resolve(mockEventosRemote.upsert(rows));
  }

  then<TResult1 = Result, TResult2 = never>(
    onfulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(mockEventosRemote.select(this.columns, this.cursor, this.max)).then(
      onfulfilled,
      onrejected,
    );
  }
}

class EmptyRowsQuery implements PromiseLike<{ data: Record<string, unknown>[]; error: null }> {
  select(): this {
    return this;
  }

  eq(_column: string, _value: unknown): this {
    return this;
  }

  not(_column: string, _operator: string, _value: unknown): this {
    return this;
  }

  order(_column: string, _options?: { ascending?: boolean }): this {
    return this;
  }

  range(_from: number, _to: number): this {
    return this;
  }

  then<TResult1 = { data: Record<string, unknown>[]; error: null }, TResult2 = never>(
    onfulfilled?:
      | ((value: { data: Record<string, unknown>[]; error: null }) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve({ data: [], error: null }).then(onfulfilled, onrejected);
  }
}

/**
 * Valoraciones (Spec 14a): `stand_ratings` y `event_ratings` con la semántica de Postgres.
 *
 * - `upsert(…, { onConflict, ignoreDuplicates: true })` ignora las filas cuya clave natural ya
 *   existe; un `id` repetido con otra clave natural da 23505.
 * - `rejectRow(id, code)`: el servidor rechaza siempre esa fila con ese SQLSTATE (42501 RLS,
 *   23514 CHECK, 23503 FK…). Como en Postgres, una fila rechazada hace fallar el lote entero.
 * - `online = false` o `failNextUpsert()`: error de red (sin `code`).
 * - `ranking` y `eventRatings`: lo que devuelven la RPC `ranking_stands` y el SELECT.
 */
type RatingTable = 'stand_ratings' | 'event_ratings';
type RatingRow = Record<string, unknown> & { id: string };
type RemoteError = { message: string; code: string };

const NATURAL_KEY: Record<RatingTable, (row: RatingRow) => string> = {
  stand_ratings: (row) => `${row.user_id}|${row.stand_id}`,
  event_ratings: (row) => `${row.evento_id}|${row.user_id}`,
};
const ON_CONFLICT: Record<RatingTable, string> = {
  stand_ratings: 'user_id,stand_id',
  event_ratings: 'evento_id,user_id',
};

class FakeValoracionesRemote {
  online = true;
  readonly tables: Record<RatingTable, Map<string, RatingRow>> = {
    stand_ratings: new Map(),
    event_ratings: new Map(),
  };
  readonly upserts: { table: RatingTable; rows: RatingRow[] }[] = [];
  readonly rejections = new Map<string, string>();
  ranking: Record<string, unknown>[] = [];
  rankingError: RemoteError | null = null;
  eventRatings: RatingRow[] = [];
  readonly selects: { table: string; eventoId: unknown; from: number; to: number }[] = [];
  private failUpserts = 0;

  reset(): void {
    this.online = true;
    this.tables.stand_ratings.clear();
    this.tables.event_ratings.clear();
    this.upserts.length = 0;
    this.rejections.clear();
    this.ranking = [];
    this.rankingError = null;
    this.eventRatings = [];
    this.selects.length = 0;
    this.failUpserts = 0;
  }

  rejectRow(id: string, code: string): this {
    this.rejections.set(id, code);
    return this;
  }

  failNextUpsert(): void {
    this.failUpserts += 1;
  }

  upsert(
    table: RatingTable,
    rows: RatingRow[],
    options: { onConflict?: string; ignoreDuplicates?: boolean },
  ): { error: RemoteError | null } {
    if (options.onConflict !== ON_CONFLICT[table] || options.ignoreDuplicates !== true) {
      throw new Error(`Upsert de ${table} sin ON CONFLICT (${ON_CONFLICT[table]}) DO NOTHING.`);
    }
    for (const row of rows) {
      if ('synced' in row) throw new Error(`La columna local «synced» no debe subirse (${table}).`);
      if (table === 'stand_ratings' && 'evento_id' in row) {
        throw new Error('stand_ratings no debe subir evento_id: lo fija el servidor.');
      }
    }
    this.upserts.push({ table, rows });
    if (!this.online || this.failUpserts > 0) {
      if (this.failUpserts > 0) this.failUpserts -= 1;
      return { error: { message: 'TypeError: Network request failed', code: '' } };
    }

    // Todo o nada, como una sentencia INSERT de Postgres.
    const stored = this.tables[table];
    const staged = new Map(stored);
    for (const row of rows) {
      const code = this.rejections.get(row.id);
      if (code) return { error: { message: `rechazada (${code})`, code } };
      const key = NATURAL_KEY[table](row);
      if (staged.has(key)) continue;
      if ([...staged.values()].some((existing) => existing.id === row.id)) {
        return { error: { message: 'duplicate key value violates unique constraint', code: '23505' } };
      }
      staged.set(key, { ...row });
    }
    stored.clear();
    for (const [key, row] of staged) stored.set(key, row);
    return { error: null };
  }

  rpcRanking(parameters: Record<string, unknown>): { data: unknown; error: RemoteError | null } {
    if (!this.online) return { data: null, error: { message: 'Network request failed', code: '' } };
    if (this.rankingError) return { data: null, error: this.rankingError };
    return {
      data: this.ranking.filter((row) => row.evento_id === parameters.p_evento_id),
      error: null,
    };
  }

  select(eventoId: unknown, from: number, to: number): { data: RatingRow[] | null; error: RemoteError | null } {
    this.selects.push({ table: 'event_ratings', eventoId, from, to });
    if (!this.online) return { data: null, error: { message: 'Network request failed', code: '' } };
    const data = this.eventRatings
      .filter((row) => row.evento_id === eventoId)
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(from, to + 1)
      .map((row) => ({ ...row }));
    return { data, error: null };
  }
}

export const mockValoracionesRemote = new FakeValoracionesRemote();

class ValoracionesQuery implements PromiseLike<{ data: RatingRow[] | null; error: RemoteError | null }> {
  private eventoId: unknown = null;
  private from = 0;
  private to = Number.MAX_SAFE_INTEGER;
  private readonly table: RatingTable;

  constructor(table: RatingTable) {
    this.table = table;
  }

  upsert(
    rows: RatingRow[],
    options: { onConflict?: string; ignoreDuplicates?: boolean } = {},
  ): Promise<{ error: RemoteError | null }> {
    return Promise.resolve(mockValoracionesRemote.upsert(this.table, rows, options));
  }

  select(): this {
    return this;
  }

  eq(_column: string, value: unknown): this {
    this.eventoId = value;
    return this;
  }

  order(): this {
    return this;
  }

  range(from: number, to: number): this {
    this.from = from;
    this.to = to;
    return this;
  }

  then<TResult1 = { data: RatingRow[] | null; error: RemoteError | null }, TResult2 = never>(
    onfulfilled?:
      | ((value: { data: RatingRow[] | null; error: RemoteError | null }) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve(mockValoracionesRemote.select(this.eventoId, this.from, this.to)).then(
      onfulfilled,
      onrejected,
    );
  }
}

/** Sustituto del módulo `src/lib/supabase` (se usa con `jest.mock`). */
export const fakeSupabaseModule = {
  ensureSession: async (): Promise<boolean> => mockEventosRemote.hasSession,
  supabase: {
    rpc: (functionName: string, parameters: Record<string, unknown>) =>
      Promise.resolve(
        functionName === 'is_admin'
          ? { data: mockEventosRemote.isAdmin, error: null }
          : functionName === 'ranking_stands'
          ? mockValoracionesRemote.rpcRanking(parameters)
          : mockEventosRemote.rpc(functionName, parameters),
      ),
    auth: {
      getUser: async () => ({
        data: {
          user: mockEventosRemote.hasSession ? { id: mockEventosRemote.authUserId } : null,
        },
        error: null,
      }),
    },
    from: (table: string) => {
      if (table === 'stand_ratings' || table === 'event_ratings') return new ValoracionesQuery(table);
      if (table === 'user_achievements' || table === 'user_stamps') return new EmptyRowsQuery();
      if (table !== 'eventos') throw new Error(`Tabla no simulada: ${table}`);
      return new QueryBuilder();
    },
  },
};
