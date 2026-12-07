import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { GamificationRepository } from '../../src/database/GamificationRepository';
import { initializeDatabase, runMigrations } from '../../src/database/initializeDatabase';
import {
  createSyncGamification,
  type SyncGamificationContext,
} from '../../src/domain/gamification/syncGamification';
import { ensureSession } from '../../src/lib/supabase';
import { supabaseRatingsRemote } from '../../src/sync/supabaseGamificationRemote';
import { mockEventosRemote, mockValoracionesRemote } from '../helpers/fakeSupabase';
import { createTempDatabase, plain } from '../helpers/sqliteHarness';

// Sin Supabase ni red real: el adaptador se prueba contra un doble en memoria.
jest.mock('../../src/lib/supabase', () => require('../helpers/fakeSupabase').fakeSupabaseModule);

const EVENTO = '00000000-0000-4000-8000-0000000000e1';
const ANA = 'd1000000-0000-4000-8000-000000000001';
const LUIS = 'd1000000-0000-4000-8000-000000000002';
const STAND_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const STAND_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const STAND_C = 'cccccccc-0000-4000-8000-00000000000c';
const NOW = '2026-12-04T12:00:00.000Z';
const ASISTENTE: SyncGamificationContext = {
  eventoId: EVENTO,
  esOrganizador: false,
  userId: ANA,
  rolEvento: 'ATTENDEE',
};
const ORGANIZADOR: SyncGamificationContext = {
  eventoId: EVENTO,
  esOrganizador: true,
  userId: null,
  rolEvento: null,
};

describe('[US-14a.2] [US-14a.3] sincronización de valoraciones con Supabase', () => {
  let temp: ReturnType<typeof createTempDatabase>;
  let avisos: string[];
  let sync: (context: SyncGamificationContext) => ReturnType<ReturnType<typeof createSyncGamification>>;

  beforeEach(async () => {
    mockEventosRemote.reset();
    mockValoracionesRemote.reset();
    temp = createTempDatabase();
    await initializeDatabase(temp.database);
    await runMigrations(temp.database);
    temp.sqlite.exec(`
      INSERT INTO eventos (id, titulo, fecha_inicio, fecha_fin, ubicacion, updated_at, sync_status)
      VALUES ('${EVENTO}', 'Demo', '${NOW}', '2026-12-04T18:00:00.000Z', 'Sala', '${NOW}', 'synced');
      INSERT INTO stands (id, name, map_x, map_y, evento_id) VALUES
        ('${STAND_A}', 'Estand A', 0, 0, '${EVENTO}'),
        ('${STAND_B}', 'Estand B', 0, 0, '${EVENTO}'),
        ('${STAND_C}', 'Estand C', 0, 0, '${EVENTO}');
    `);
    avisos = [];
    sync = createSyncGamification({
      repository: new GamificationRepository(temp.database),
      remote: supabaseRatingsRemote,
      clock: { now: () => new Date(NOW) },
      ensureSession,
      warn: (mensaje) => avisos.push(mensaje),
    });
  });

  afterEach(() => {
    temp.cleanup();
  });

  function valorarStand(n: number, standId = STAND_A, userId = ANA): string {
    const id = `50000000-0000-4000-8000-00000000000${n}`;
    temp.sqlite
      .prepare(
        `INSERT INTO stand_ratings (id, user_id, stand_id, stars, created_at, synced)
         VALUES (?, ?, ?, 4, ?, 0)`,
      )
      .run(id, userId, standId, NOW);
    return id;
  }

  function valorarEvento(n: number, comment: string | null = null): string {
    const id = `e0000000-0000-4000-8000-00000000000${n}`;
    temp.sqlite
      .prepare(
        `INSERT INTO event_ratings (id, evento_id, user_id, stars, comment, created_at, synced)
         VALUES (?, ?, ?, 5, ?, ?, 0)`,
      )
      .run(id, EVENTO, ANA, comment, NOW);
    return id;
  }

  const pendientes = (tabla: string) =>
    (temp.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${tabla} WHERE synced = 0`).get() as { n: number }).n;

  it('sube con ON CONFLICT DO NOTHING por clave natural, sin synced ni evento_id', async () => {
    valorarStand(1);
    valorarEvento(1, 'Genial');

    await sync(ASISTENTE);

    expect(pendientes('stand_ratings')).toBe(0);
    expect(pendientes('event_ratings')).toBe(0);
    expect(mockValoracionesRemote.upserts.map((u) => u.table)).toEqual(['stand_ratings', 'event_ratings']);
    expect(Object.keys(mockValoracionesRemote.upserts[0].rows[0]).sort()).toEqual(
      ['created_at', 'id', 'stand_id', 'stars', 'user_id'],
    );
    expect(mockValoracionesRemote.upserts[1].rows[0]).toMatchObject({ evento_id: EVENTO, comment: 'Genial' });
  });

  it('repetir la subida tras un corte no duplica nada en el remoto', async () => {
    valorarStand(1);
    mockValoracionesRemote.failNextUpsert();

    await expect(sync(ASISTENTE)).rejects.toMatchObject({ message: expect.stringMatching(/Network/) });
    expect(pendientes('stand_ratings')).toBe(1);

    await sync(ASISTENTE);
    temp.sqlite.exec('UPDATE stand_ratings SET synced = 0');
    await sync(ASISTENTE);

    expect(mockValoracionesRemote.tables.stand_ratings.size).toBe(1);
    expect(pendientes('stand_ratings')).toBe(0);
  });

  it('si el lote falla, reintenta fila a fila: descarta 42501, confirma lo ya existente y deja 23503', async () => {
    const buena = valorarStand(1);
    const rls = valorarStand(2, STAND_B);
    const fk = valorarStand(3, STAND_C);
    // Mismo usuario y estand en otro móvil con otro id: el servidor ya la tiene.
    mockValoracionesRemote.tables.stand_ratings.set(`${ANA}|${STAND_A}`, { id: 'otra', user_id: ANA, stand_id: STAND_A });
    mockValoracionesRemote.rejectRow(rls, '42501').rejectRow(fk, '23503');

    const resultado = await sync(ASISTENTE);

    const estado = plain(temp.sqlite.prepare('SELECT id, synced FROM stand_ratings ORDER BY id').all());
    expect(estado).toEqual([
      { id: buena, synced: 1 },
      { id: rls, synced: 1 },
      { id: fk, synced: 0 },
    ]);
    expect(resultado).toMatchObject({ subidas: 1, descartadas: 1 });
    expect(avisos).toEqual([expect.stringContaining('42501')]);
    // 1 lote + 3 filas sueltas.
    expect(mockValoracionesRemote.upserts.filter((u) => u.table === 'stand_ratings')).toHaveLength(4);
  });

  it('un id repetido (23505) cuenta como confirmado', async () => {
    const id = valorarEvento(1);
    mockValoracionesRemote.tables.event_ratings.set('otro|evento', { id, evento_id: 'otro', user_id: LUIS });

    await sync(ASISTENTE);

    expect(pendientes('event_ratings')).toBe(0);
    expect(avisos).toEqual([]);
  });

  it('sin sesión no llama a Supabase', async () => {
    mockEventosRemote.hasSession = false;
    valorarStand(1);

    const resultado = await sync(ASISTENTE);

    expect(resultado.sinSesion).toBe(true);
    expect(mockValoracionesRemote.upserts).toHaveLength(0);
    expect(pendientes('stand_ratings')).toBe(1);
  });

  it('baja la RPC ranking_stands a ranking_cache, convirtiendo numeric a número', async () => {
    mockValoracionesRemote.ranking = [
      { evento_id: EVENTO, stand_id: STAND_A, bayesian_score: '4.10', average_stars: '4.50', rating_count: 2, stamp_count: 0 },
      { evento_id: EVENTO, stand_id: STAND_B, bayesian_score: 3.9, average_stars: null, rating_count: 0, stamp_count: 0 },
    ];

    await sync(ASISTENTE);

    expect(
      plain(temp.sqlite.prepare('SELECT stand_id, score, average, rating_count FROM ranking_cache ORDER BY stand_id').all()),
    ).toEqual([
      { stand_id: STAND_A, score: 4.1, average: 4.5, rating_count: 2 },
      { stand_id: STAND_B, score: 3.9, average: null, rating_count: 0 },
    ]);
    expect(mockValoracionesRemote.selects).toHaveLength(0);
  });

  it('si la RPC falla (p. ej. 42501 sin ser miembro) la caché anterior sigue intacta', async () => {
    temp.sqlite.exec(
      `INSERT INTO ranking_cache (evento_id, stand_id, score, rating_count, average, stamp_count)
       VALUES ('${EVENTO}', '${STAND_A}', 4.2, 3, 4.5, 0)`,
    );
    mockValoracionesRemote.rankingError = { message: 'no_autorizado', code: '42501' };

    await expect(sync(ASISTENTE)).rejects.toMatchObject({ code: '42501' });

    expect(plain(temp.sqlite.prepare('SELECT score FROM ranking_cache').all())).toEqual([{ score: 4.2 }]);
  });

  it('el organizador baja las event_ratings de su evento por páginas, sin duplicarlas', async () => {
    mockValoracionesRemote.eventRatings = [
      { id: 'f0000000-0000-4000-8000-000000000001', evento_id: EVENTO, user_id: LUIS, stars: 3, comment: 'Bien', created_at: NOW },
      { id: 'f0000000-0000-4000-8000-000000000002', evento_id: 'otro', user_id: LUIS, stars: 1, comment: null, created_at: NOW },
    ];

    await sync(ORGANIZADOR);
    await sync(ORGANIZADOR);

    expect(
      plain(temp.sqlite.prepare('SELECT user_id, comment, synced FROM event_ratings').all()),
    ).toEqual([{ user_id: LUIS, comment: 'Bien', synced: 1 }]);
    expect(mockValoracionesRemote.selects[0]).toMatchObject({ eventoId: EVENTO, from: 0, to: 999 });
  });
});
