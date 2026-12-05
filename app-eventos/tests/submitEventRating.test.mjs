import assert from 'node:assert/strict';
import test from 'node:test';
import { GamificationRepository } from '../src/database/GamificationRepository.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { EventRatingError } from '../src/domain/gamification/eventRating.ts';
import { submitEventRating } from '../src/domain/gamification/submitEventRating.ts';
import { FakeClock } from './gamificationFakes.mjs';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 14b, US-14b.5: guardar la valoración del evento en SQLite.

const EVENTO_ID = 'eeeeeeee-0000-4000-8000-000000000055';
const USER_ID = '850e8400-e29b-41d4-a716-0000000000dd';
const NOW = '2026-12-05T18:00:00.000Z';
let idCounter = 0;
const ids = { uuid: () => `00000000-0000-4000-8000-${String((idCounter += 1)).padStart(12, '0')}` };

async function withDatabase(run) {
  const temp = createTempDatabase('your-way-event-rating-');
  try {
    const wasDev = globalThis.__DEV__;
    globalThis.__DEV__ = false;
    try {
      await initializeAppDatabase(temp.database);
    } finally {
      globalThis.__DEV__ = wasDev;
    }
    const repository = new GamificationRepository(temp.database);
    const valorar = (input) =>
      submitEventRating(
        { repository, ids, clock: new FakeClock(NOW) },
        { userId: USER_ID, eventoId: EVENTO_ID, rol: 'ATTENDEE', score: 4, comment: null, ...input },
      );
    await run({ valorar, repository, sqlite: temp.sqlite });
  } finally {
    temp.cleanup();
  }
}

const count = (sqlite, sql) => sqlite.prepare(sql).get().n;

test('[US-14b.5] guarda la valoración con synced = 0, el comentario recortado y sin XP', async () => {
  await withDatabase(async ({ valorar, repository, sqlite }) => {
    const rating = await valorar({ score: 5, comment: '  Genial  ' });

    const fila = sqlite.prepare('SELECT * FROM event_ratings').get();
    assert.deepEqual(
      [fila.id, fila.evento_id, fila.user_id, fila.stars, fila.comment, fila.created_at, fila.synced],
      [rating.id, EVENTO_ID, USER_ID, 5, 'Genial', NOW, 0],
    );
    assert.equal(count(sqlite, 'SELECT COUNT(*) AS n FROM xp_transactions'), 0);
    assert.deepEqual(await repository.getEventRating(USER_ID, EVENTO_ID), rating);
    assert.deepEqual(await repository.listPendingEventRatings(), [rating]);
  });
});

test('[US-14b.5] un comentario de solo espacios se guarda como NULL', async () => {
  await withDatabase(async ({ valorar, sqlite }) => {
    await valorar({ comment: '    ' });

    assert.equal(sqlite.prepare('SELECT comment FROM event_ratings').get().comment, null);
  });
});

test('[US-14b.5] no deja volver a valorar ni guarda filas si una regla falla', async () => {
  await withDatabase(async ({ valorar, repository, sqlite }) => {
    assert.equal(await repository.getEventRating(USER_ID, EVENTO_ID), null);
    await valorar({ score: 3 });

    await assert.rejects(valorar({ score: 5 }), (e) => e instanceof EventRatingError && e.code === 'ALREADY_RATED');
    await assert.rejects(
      valorar({ userId: 'otro-usuario', rol: 'STAFF' }),
      (e) => e instanceof EventRatingError && e.code === 'ROLE_NOT_ALLOWED',
    );
    await assert.rejects(
      valorar({ userId: 'otro-usuario', comment: 'a'.repeat(501) }),
      (e) => e instanceof EventRatingError && e.code === 'COMMENT_TOO_LONG',
    );
    assert.equal(count(sqlite, 'SELECT COUNT(*) AS n FROM event_ratings'), 1);
    assert.equal(sqlite.prepare('SELECT stars FROM event_ratings').get().stars, 3);
  });
});
