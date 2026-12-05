import assert from 'node:assert/strict';
import test from 'node:test';
import { GamificationRepository } from '../src/database/GamificationRepository.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { fechaComentario, resumirValoracionesEvento } from '../src/domain/gamification/resumenValoracionEvento.ts';
import { createTempDatabase } from './sqliteHarness.mjs';

// Spec 14b, US-14b.6: «Valoración del evento» en el Resumen del organizador.

const valoracion = (id, stars, comment, created_at) => ({
  id,
  evento_id: 'ev-1',
  user_id: `u-${id}`,
  stars,
  comment,
  created_at,
});

test('[US-14b.6] sin valoraciones no hay media ni comentarios', () => {
  assert.deepEqual(resumirValoracionesEvento([]), { media: null, total: 0, comentarios: [] });
});

test('[US-14b.6] la media cuenta todas las valoraciones, también las que no tienen comentario', () => {
  const resumen = resumirValoracionesEvento([
    valoracion('a', 5, null, '2026-12-05T10:00:00.000Z'),
    valoracion('b', 4, 'Bien', '2026-12-05T11:00:00.000Z'),
    valoracion('c', 4, null, '2026-12-05T12:00:00.000Z'),
  ]);
  assert.equal(resumen.total, 3);
  assert.ok(Math.abs(resumen.media - 13 / 3) < 1e-9);
  assert.deepEqual(resumen.comentarios.map((c) => c.id), ['b']);
});

test('[US-14b.6] los comentarios van del más reciente al más antiguo (y por id si empatan)', () => {
  const resumen = resumirValoracionesEvento([
    valoracion('a', 3, 'Primero', '2026-12-05T09:00:00.000Z'),
    valoracion('c', 5, 'Último', '2026-12-05T18:00:00.000Z'),
    valoracion('b', 4, 'Empate b', '2026-12-05T12:00:00.000Z'),
    valoracion('d', 2, 'Empate d', '2026-12-05T12:00:00.000Z'),
  ]);
  assert.deepEqual(resumen.comentarios.map((c) => c.comentario), ['Último', 'Empate d', 'Empate b', 'Primero']);
  assert.deepEqual(resumen.comentarios[0], {
    id: 'c',
    estrellas: 5,
    comentario: 'Último',
    creadoAt: '2026-12-05T18:00:00.000Z',
  });
});

test('[US-14b.6] la fecha del comentario se muestra en hora local con dos dígitos', () => {
  assert.equal(fechaComentario(new Date(2026, 11, 5, 8, 7).toISOString()), '05/12/2026 08:07');
});

// --- GamificationRepository.listEventRatings + SQLite real ---

test('[US-14b.6] listEventRatings lee solo las bajadas (synced = 1) del evento, de la más reciente a la más antigua', async () => {
  const temp = createTempDatabase('your-way-resumen-valoracion-');
  try {
    const wasDev = globalThis.__DEV__;
    globalThis.__DEV__ = false;
    try {
      await initializeAppDatabase(temp.database);
    } finally {
      globalThis.__DEV__ = wasDev;
    }
    const repository = new GamificationRepository(temp.database);
    await repository.insertDownloadedEventRatings([
      valoracion('a', 4, 'Antigua', '2026-12-05T09:00:00.000Z'),
      valoracion('b', 5, null, '2026-12-05T18:00:00.000Z'),
      { ...valoracion('otro', 1, 'De otro evento', '2026-12-05T19:00:00.000Z'), evento_id: 'ev-2' },
    ]);
    // Una pendiente de subir (synced = 0) no la ha bajado el organizador: no cuenta.
    await repository.insertEventRating(valoracion('p', 2, 'Pendiente', '2026-12-05T20:00:00.000Z'));

    const leidas = await repository.listEventRatings('ev-1');

    assert.deepEqual(leidas.map((r) => r.id), ['b', 'a']);
    assert.equal(leidas[1].comment, 'Antigua');
  } finally {
    temp.cleanup();
  }
});
