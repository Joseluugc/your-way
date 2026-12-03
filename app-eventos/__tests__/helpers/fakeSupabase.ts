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
  readonly rows = new Map<string, Row>();
  readonly upserts: Record<string, unknown>[][] = [];
  readonly rpcCalls: { functionName: string; parameters: Record<string, unknown> }[] = [];
  private shouldFailUpsert = false;
  private nextUpsertError: PostgresError | null = null;
  private clock = Date.parse('2026-11-20T09:00:00.000Z');

  reset(): void {
    this.online = true;
    this.hasSession = true;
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

/** Sustituto del módulo `src/lib/supabase` (se usa con `jest.mock`). */
export const fakeSupabaseModule = {
  ensureSession: async (): Promise<boolean> => mockEventosRemote.hasSession,
  supabase: {
    rpc: (functionName: string, parameters: Record<string, unknown>) =>
      Promise.resolve(mockEventosRemote.rpc(functionName, parameters)),
    from: (table: string) => {
      if (table !== 'eventos') throw new Error(`Tabla no simulada: ${table}`);
      return new QueryBuilder();
    },
  },
};
