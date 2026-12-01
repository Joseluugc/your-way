import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { RatingRepository } from '../src/database/RatingRepository.ts';
import { RatingError } from '../src/domain/gamification/rating.ts';
import { MAP_SEED_EVENT_IDS } from '../src/domain/map/mapMockData.ts';
import { FakeClock } from './gamificationFakes.mjs';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 10, US-10.2: valoraciones de estands sellados guardadas en `stand_ratings`.

const EVENTO_ID = MAP_SEED_EVENT_IDS[0];
const OTRO_EVENTO_ID = MAP_SEED_EVENT_IDS[1];
const USER_ID = '850e8400-e29b-41d4-a716-0000000000aa';
// A y B son del evento; C es de otro evento. A y C tienen sello; B no.
const STAND_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const STAND_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const STAND_C = 'cccccccc-0000-4000-8000-00000000000c';
const NOW = '2026-12-01T10:00:00.000Z';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function withRepository(run) {
  const temp = createTempDatabase('your-way-rating-repo-');
  try {
    const wasDev = globalThis.__DEV__;
    globalThis.__DEV__ = false;
    try {
      await initializeAppDatabase(temp.database);
    } finally {
      globalThis.__DEV__ = wasDev;
    }
    seedStandsAndStamps(temp.sqlite);
    // Ids por defecto (`cryptoIds`) para comprobar el UUID v4; reloj fijo.
    const repository = new RatingRepository(temp.database, undefined, new FakeClock(NOW));
    await run({ repository, sqlite: temp.sqlite });
  } finally {
    temp.cleanup();
  }
}

function seedStandsAndStamps(sqlite) {
  const insertStand = sqlite.prepare(
    'INSERT INTO stands (id, name, map_x, map_y, evento_id) VALUES (?, ?, 0, 0, ?)',
  );
  insertStand.run(STAND_A, 'Estand A', EVENTO_ID);
  insertStand.run(STAND_B, 'Estand B', EVENTO_ID);
  insertStand.run(STAND_C, 'Estand C', OTRO_EVENTO_ID);

  const insertStamp = sqlite.prepare(
    `INSERT INTO user_stamps (
       id, user_id, stand_id, evento_id, scanned_at, zone_level_at_scan,
       applied_multiplier, trivia_result, trivia_answered_at, synced
     ) VALUES (?, ?, ?, ?, ?, NULL, 1, 'PENDING', NULL, 0)`,
  );
  insertStamp.run('stamp-a', USER_ID, STAND_A, EVENTO_ID, '2026-12-01T09:00:00.000Z');
  insertStamp.run('stamp-c', USER_ID, STAND_C, OTRO_EVENTO_ID, '2026-12-01T09:30:00.000Z');
}

function ratingRows(sqlite) {
  return sqlite
    .prepare('SELECT id, user_id, stand_id, stars, created_at, synced FROM stand_ratings ORDER BY id')
    .all();
}

function esRatingError(code) {
  return (error) => {
    assert.ok(error instanceof RatingError, 'debe ser un RatingError');
    assert.equal(error.code, code);
    return true;
  };
}

test('rateStand sobre un estand sellado guarda 1 fila con UUID v4, stars y synced = 0', async () => {
  await withRepository(async ({ repository, sqlite }) => {
    const rating = await repository.rateStand({ userId: USER_ID, standId: STAND_A, score: 4 });

    assert.match(rating.id, UUID_V4);
    assert.deepEqual(rating, {
      id: rating.id,
      user_id: USER_ID,
      stand_id: STAND_A,
      stars: 4,
      created_at: NOW,
    });
    const rows = ratingRows(sqlite);
    assert.equal(rows.length, 1);
    assert.deepEqual({ ...rows[0] }, { ...rating, synced: 0 });
  });
});

test('rateStand con nota 0 o 6 lanza SCORE_OUT_OF_RANGE y no inserta', async () => {
  await withRepository(async ({ repository, sqlite }) => {
    for (const score of [0, 6]) {
      await assert.rejects(
        repository.rateStand({ userId: USER_ID, standId: STAND_A, score }),
        esRatingError('SCORE_OUT_OF_RANGE'),
      );
    }
    assert.equal(ratingRows(sqlite).length, 0);
  });
});

test('rateStand sin sello lanza STAND_NOT_STAMPED y no inserta', async () => {
  await withRepository(async ({ repository, sqlite }) => {
    await assert.rejects(
      repository.rateStand({ userId: USER_ID, standId: STAND_B, score: 4 }),
      esRatingError('STAND_NOT_STAMPED'),
    );
    assert.equal(ratingRows(sqlite).length, 0);
  });
});

test('una segunda rateStand del mismo estand lanza ALREADY_RATED y deja 1 fila', async () => {
  await withRepository(async ({ repository, sqlite }) => {
    await repository.rateStand({ userId: USER_ID, standId: STAND_A, score: 4 });
    await assert.rejects(
      repository.rateStand({ userId: USER_ID, standId: STAND_A, score: 2 }),
      esRatingError('ALREADY_RATED'),
    );
    const rows = ratingRows(sqlite);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].stars, 4);
  });
});

test('dos rateStand simultáneas: el UNIQUE se traduce a ALREADY_RATED y queda 1 fila', async () => {
  await withRepository(async ({ repository, sqlite }) => {
    const results = await Promise.allSettled([
      repository.rateStand({ userId: USER_ID, standId: STAND_A, score: 5 }),
      repository.rateStand({ userId: USER_ID, standId: STAND_A, score: 3 }),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    esRatingError('ALREADY_RATED')(rejected[0].reason);
    assert.equal(ratingRows(sqlite).length, 1);
  });
});

test('listRatings devuelve solo las valoraciones de estands del evento', async () => {
  await withRepository(async ({ repository }) => {
    const ratingA = await repository.rateStand({ userId: USER_ID, standId: STAND_A, score: 4 });
    await repository.rateStand({ userId: USER_ID, standId: STAND_C, score: 5 });

    assert.deepEqual(await repository.listRatings(USER_ID, EVENTO_ID), [ratingA]);
    const otroEvento = await repository.listRatings(USER_ID, OTRO_EVENTO_ID);
    assert.deepEqual(
      otroEvento.map((rating) => rating.stand_id),
      [STAND_C],
    );
  });
});

test('getRating devuelve la valoración o null', async () => {
  await withRepository(async ({ repository }) => {
    assert.equal(await repository.getRating(USER_ID, STAND_A), null);
    const rating = await repository.rateStand({ userId: USER_ID, standId: STAND_A, score: 3 });
    assert.deepEqual(await repository.getRating(USER_ID, STAND_A), rating);
  });
});

test('insertRating guarda la valoración pendiente de subir (synced = 0)', async () => {
  await withRepository(async ({ repository, sqlite }) => {
    const rating = {
      id: '11111111-2222-4333-8444-555555555555',
      user_id: USER_ID,
      stand_id: STAND_A,
      stars: 5,
      created_at: NOW,
    };
    await repository.insertRating(rating);
    assert.deepEqual(
      ratingRows(sqlite).map((row) => ({ ...row })),
      [{ ...rating, synced: 0 }],
    );
  });
});
