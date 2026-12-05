import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EventRatingError,
  MAX_COMENTARIO,
  assertCanRateEvent,
  contarCaracteres,
  eventoAbiertoParaValorar,
  normalizarComentario,
  puedeValorarEvento,
} from '../src/domain/gamification/eventRating.ts';

// Spec 14b, US-14b.5: reglas de la valoración del evento.

const valida = { score: 4, comment: null, rol: 'ATTENDEE', existing: null };
const existente = {
  id: 'er-1',
  evento_id: 'ev-1',
  user_id: 'u-1',
  stars: 5,
  comment: null,
  created_at: '2026-12-05T10:00:00.000Z',
};

function lanza(input, code) {
  assert.throws(
    () => assertCanRateEvent(input),
    (error) => error instanceof EventRatingError && error.code === code && error.message.length > 0,
  );
}

test('[US-14b.5] SCORE_OUT_OF_RANGE: la nota es un entero de 1 a 5', () => {
  for (const score of [0, 6, 3.5, Number.NaN]) lanza({ ...valida, score }, 'SCORE_OUT_OF_RANGE');
  for (const score of [1, 5]) assert.doesNotThrow(() => assertCanRateEvent({ ...valida, score }));
});

test('[US-14b.5] COMMENT_TOO_LONG: 500 caracteres se aceptan y 501 no', () => {
  assert.equal(MAX_COMENTARIO, 500);
  assert.doesNotThrow(() => assertCanRateEvent({ ...valida, comment: 'a'.repeat(500) }));
  lanza({ ...valida, comment: 'a'.repeat(501) }, 'COMMENT_TOO_LONG');
  // Los espacios de los extremos no cuentan.
  assert.doesNotThrow(() => assertCanRateEvent({ ...valida, comment: `  ${'a'.repeat(500)}  ` }));
});

test('[US-14b.5] ROLE_NOT_ALLOWED: solo ATTENDEE, VIP y EXHIBITOR', () => {
  for (const rol of ['ATTENDEE', 'VIP', 'EXHIBITOR']) {
    assert.equal(puedeValorarEvento(rol), true);
    assert.doesNotThrow(() => assertCanRateEvent({ ...valida, rol }));
  }
  for (const rol of ['STAFF', null]) {
    assert.equal(puedeValorarEvento(rol), false);
    lanza({ ...valida, rol }, 'ROLE_NOT_ALLOWED');
  }
});

test('[US-14b.5] ALREADY_RATED: una sola valoración por persona y evento', () => {
  lanza({ ...valida, existing: existente }, 'ALREADY_RATED');
});

test('[US-14b.5] el comentario se recorta y queda null si está vacío o es de solo espacios', () => {
  assert.equal(normalizarComentario(null), null);
  assert.equal(normalizarComentario(''), null);
  assert.equal(normalizarComentario('   \n\t '), null);
  assert.equal(normalizarComentario('  Muy bien  '), 'Muy bien');
});

test('[US-14b.5] los caracteres se cuentan como los ve la persona: un emoji es uno', () => {
  assert.equal(contarCaracteres('👍'), 1);
  assert.equal(contarCaracteres('ñandú'), 5);
  assert.doesNotThrow(() => assertCanRateEvent({ ...valida, comment: '👍'.repeat(500) }));
  lanza({ ...valida, comment: '👍'.repeat(501) }, 'COMMENT_TOO_LONG');
});

test('[US-14b.5] desde el pasaporte solo se valora con el evento abierto y sin finalizar', () => {
  assert.equal(eventoAbiertoParaValorar({ abierto_at: '2026-12-05T09:00:00Z', finalizado_at: null }), true);
  assert.equal(eventoAbiertoParaValorar({ abierto_at: null, finalizado_at: null }), false);
  assert.equal(
    eventoAbiertoParaValorar({ abierto_at: '2026-12-05T09:00:00Z', finalizado_at: '2026-12-05T20:00:00Z' }),
    false,
  );
  assert.equal(eventoAbiertoParaValorar(undefined), false);
});
