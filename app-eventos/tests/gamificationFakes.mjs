/**
 * Dobles de test del módulo de Gamificación: reloj, aleatoriedad e ids deterministas,
 * un bus que registra lo publicado y un remoto en memoria que imita a Supabase.
 */
/** Reloj controlable (`ClockPort`). */
export class FakeClock {
  constructor(start = '2026-11-15T10:00:00.000Z') {
    this.ms = typeof start === 'number' ? start : Date.parse(start);
  }

  now() {
    return new Date(this.ms);
  }

  advance(ms) {
    this.ms += ms;
    return this.now();
  }

  set(iso) {
    this.ms = Date.parse(iso);
    return this.now();
  }
}

/** Aleatoriedad reproducible (`RandomPort`): mulberry32, devuelve números en [0, 1). */
export class SeededRandom {
  constructor(seed = 1) {
    this.state = seed >>> 0;
  }

  next() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

/** UUID v4 deterministas (`IdGeneratorPort`): 00000000-0000-4000-8000-000000000001, … */
export class SequentialIds {
  constructor(prefix = '00000000') {
    this.prefix = prefix;
    this.counter = 0;
  }

  uuid() {
    this.counter += 1;
    return `${this.prefix}-0000-4000-8000-${String(this.counter).padStart(12, '0')}`;
  }
}

/**
 * Bus en memoria (`EventBusPort`) que registra cada `publish` en `published`.
 * Entrega síncrona a los suscriptores, en orden de suscripción.
 */
export class RecordingEventBus {
  constructor() {
    this.handlers = new Map();
    this.published = [];
  }

  publish(name, payload) {
    this.published.push({ name, payload });
    for (const handler of [...(this.handlers.get(name) ?? [])]) {
      handler(payload);
    }
  }

  subscribe(name, handler) {
    if (!this.handlers.has(name)) {
      this.handlers.set(name, new Set());
    }
    this.handlers.get(name).add(handler);
    return () => this.handlers.get(name).delete(handler);
  }

  /** Payloads publicados con ese nombre, en orden. */
  payloadsOf(name) {
    return this.published.filter((event) => event.name === name).map((event) => event.payload);
  }
}

const SPIN_STATUS_ORDER = { PENDING: 0, SPUN: 1, CONSUMED: 2, CLAIMED: 2 };

/**
 * Remoto en memoria que implementa `GamificationRemotePort` con la semántica de
 * contracts/supabase-sync.md: inserción por clave natural con `ON CONFLICT DO NOTHING`,
 * trivia solo sobre filas `PENDING` y estado de tiradas que solo avanza.
 *
 * - `connected = false` hace fallar todas las llamadas (modo avión).
 * - `failOn(method, { call })` hace fallar la n-ésima llamada (1-based) a ese método;
 *   sin `call`, falla la siguiente.
 * - `rejectRow(id, code)` hace que el servidor rechace siempre esa valoración con ese código
 *   (42501 RLS, 23514 CHECK → descartada; cualquier otro → sigue pendiente). Spec 14a.
 */
export class InMemoryRemote {
  constructor({ connected = true } = {}) {
    this.connected = connected;
    this.calls = [];
    this.failures = new Map();
    this.callCounts = new Map();
    this.tables = {
      attendee_factions: new Map(),
      user_stamps: new Map(),
      stand_ratings: new Map(),
      user_achievements: new Map(),
      roulette_spins: new Map(),
      xp_transactions: new Map(),
      event_ratings: new Map(),
      reto_intentos: new Map(),
    };
    this.rejections = new Map();
    this.downloads = {
      eventRatings: [],
      factions: [],
      standTrivia: [],
      configs: [],
      standRanking: [],
      factionScores: [],
    };
  }

  failOn(method, { call } = {}) {
    const count = this.callCounts.get(method) ?? 0;
    this.failures.set(method, call ?? count + 1);
    return this;
  }

  /** Datos que devuelven las descargas. */
  seed(downloads) {
    Object.assign(this.downloads, downloads);
    return this;
  }

  rejectRow(id, code) {
    this.rejections.set(id, code);
    return this;
  }

  rows(table) {
    return [...this.tables[table].values()];
  }

  async uploadAttendeeFactions(rows) {
    this.#enter('uploadAttendeeFactions', rows);
    this.#insertIgnoringDuplicates('attendee_factions', rows, (row) => `${row.user_id}|${row.evento_id}`);
  }

  /** Único por `(user_id, stand_id)`; el duplicado de otro móvil cuenta como confirmado. */
  async uploadUserStamps(rows) {
    this.#enter('uploadUserStamps', rows);
    return this.#uploadRatings('user_stamps', rows, (row) => `${row.user_id}|${row.stand_id}`);
  }

  async updateStampTrivia(rows) {
    this.#enter('updateStampTrivia', rows);
    for (const update of rows) {
      for (const stamp of this.tables.user_stamps.values()) {
        if (stamp.id === update.id && stamp.trivia_result === 'PENDING') {
          stamp.trivia_result = update.trivia_result;
          stamp.trivia_answered_at = update.trivia_answered_at;
        }
      }
    }
  }

  async uploadStandRatings(rows) {
    this.#enter('uploadStandRatings', rows);
    for (const row of rows) {
      if ('evento_id' in row) {
        throw new Error('stand_ratings no debe subir evento_id: lo fija el servidor.');
      }
    }
    return this.#uploadRatings('stand_ratings', rows, (row) => `${row.user_id}|${row.stand_id}`);
  }

  async uploadEventRatings(rows) {
    this.#enter('uploadEventRatings', rows);
    return this.#uploadRatings('event_ratings', rows, (row) => `${row.evento_id}|${row.user_id}`);
  }

  async uploadRetoIntentos(rows) {
    this.#enter('uploadRetoIntentos', rows);
    for (const row of rows) {
      if ('en_curso' in row) throw new Error('reto_intentos no debe subir en_curso.');
    }
    return this.#uploadRatings('reto_intentos', rows, (row) => row.id);
  }

  async downloadEventRatings(eventoId) {
    this.#enter('downloadEventRatings', eventoId);
    return this.downloads.eventRatings
      .filter((row) => row.evento_id === eventoId)
      .map((row) => ({ ...row }));
  }

  /**
   * Insignia fija: única por `(user_id, evento_id, code)`. Logro configurable (Spec 12): único por
   * `(user_id, achievement_id)`; el duplicado de otro móvil (otro id) cuenta como confirmado.
   */
  async uploadUserAchievements(rows) {
    this.#enter('uploadUserAchievements', rows);
    return this.#uploadRatings('user_achievements', rows, (row) =>
      row.achievement_id ? `${row.user_id}|${row.achievement_id}` : `${row.user_id}|${row.evento_id}|${row.code}`,
    );
  }

  async downloadUserAchievements(userId, eventoId) {
    this.#enter('downloadUserAchievements', { userId, eventoId });
    return this.rows('user_achievements')
      .filter((row) => row.user_id === userId && row.evento_id === eventoId && row.achievement_id)
      .map((row) => ({ ...row }));
  }

  async downloadUserStamps(userId, eventoId) {
    this.#enter('downloadUserStamps', { userId, eventoId });
    return this.rows('user_stamps')
      .filter((row) => row.user_id === userId && row.evento_id === eventoId)
      .map(({ id, user_id, stand_id, evento_id, scanned_at }) => ({ id, user_id, stand_id, evento_id, scanned_at }));
  }

  async uploadRouletteSpins(rows) {
    this.#enter('uploadRouletteSpins', rows);
    this.#insertIgnoringDuplicates(
      'roulette_spins',
      rows,
      (row) => `${row.user_id}|${row.evento_id}|${row.trigger_stamp_count}`,
    );
  }

  async updateRouletteSpinStatus(rows) {
    this.#enter('updateRouletteSpinStatus', rows);
    for (const update of rows) {
      for (const spin of this.tables.roulette_spins.values()) {
        if (spin.id === update.id && SPIN_STATUS_ORDER[update.status] > SPIN_STATUS_ORDER[spin.status]) {
          Object.assign(spin, update);
        }
      }
    }
  }

  async uploadXpTransactions(rows) {
    this.#enter('uploadXpTransactions', rows);
    this.#insertIgnoringDuplicates(
      'xp_transactions',
      rows,
      (row) => `${row.source_type}|${row.reference_id}`,
    );
  }

  async downloadFactions(eventoId) {
    this.#enter('downloadFactions', eventoId);
    return this.downloads.factions.filter((row) => row.evento_id === eventoId).map((row) => ({ ...row }));
  }

  async downloadStandTrivia(eventoId) {
    this.#enter('downloadStandTrivia', eventoId);
    return this.downloads.standTrivia
      .filter((row) => row.evento_id === undefined || row.evento_id === eventoId)
      .map((row) => {
        const trivia = { ...row };
        delete trivia.evento_id;
        return trivia;
      });
  }

  async downloadConfig(eventoId) {
    this.#enter('downloadConfig', eventoId);
    const config = this.downloads.configs.find((row) => row.evento_id === eventoId);
    return config ? { ...config } : null;
  }

  async downloadStandRanking(eventoId) {
    this.#enter('downloadStandRanking', eventoId);
    return this.downloads.standRanking.filter((row) => row.evento_id === eventoId).map((row) => ({ ...row }));
  }

  async downloadFactionScores(eventoId) {
    this.#enter('downloadFactionScores', eventoId);
    return this.downloads.factionScores.filter((row) => row.evento_id === eventoId).map((row) => ({ ...row }));
  }

  #enter(method, argument) {
    const count = (this.callCounts.get(method) ?? 0) + 1;
    this.callCounts.set(method, count);
    this.calls.push({ method, argument });
    if (!this.connected) {
      throw new Error(`Sin conexión (${method})`);
    }
    if (this.failures.get(method) === count) {
      this.failures.delete(method);
      throw new Error(`Fallo simulado en ${method} (llamada ${count})`);
    }
  }

  /** Valoraciones (Spec 14a): resultado por fila, con las rechazadas por `rejectRow`. */
  #uploadRatings(table, rows, naturalKey) {
    const result = { confirmed: [], discarded: [] };
    for (const row of rows) {
      const code = this.rejections.get(row.id);
      if (code === '42501' || code === '23514') {
        result.discarded.push({ id: row.id, code });
      } else if (code === undefined) {
        this.#insertIgnoringDuplicates(table, [row], naturalKey);
        result.confirmed.push(row.id);
      }
    }
    return result;
  }

  #insertIgnoringDuplicates(table, rows, naturalKey) {
    const stored = this.tables[table];
    for (const row of rows) {
      if ('synced' in row) {
        throw new Error(`La columna local «synced» no debe subirse (${table}).`);
      }
      const key = naturalKey(row);
      const duplicateId = [...stored.values()].some((existing) => existing.id === row.id);
      if (!stored.has(key) && !duplicateId) {
        stored.set(key, { ...row });
      }
    }
  }
}
