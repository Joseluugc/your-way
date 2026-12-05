import assert from 'node:assert/strict';
import test from 'node:test';
import {
  RatingError,
  assertCanRate,
  validateStars,
} from '../src/domain/gamification/rating.ts';
import { computePassport } from '../src/domain/gamification/passport.ts';

// Spec 10: reglas de valoración y cálculo del pasaporte en TS puro.

const EVENTO = 'evento-1';
const OTRO_EVENTO = 'evento-2';
const USUARIO = 'user-1';
const FECHA = '2026-12-01T10:00:00.000Z';

function stand(n, eventoId = EVENTO) {
  return { id: `stand-${n}`, name: `Estand ${n}`, evento_id: eventoId, zone_id: null };
}

function stamp(n, eventoId = EVENTO) {
  return {
    id: `stamp-${n}`,
    user_id: USUARIO,
    stand_id: `stand-${n}`,
    evento_id: eventoId,
    scanned_at: FECHA,
    zone_level_at_scan: null,
    applied_multiplier: 1,
    trivia_result: 'PENDING',
    trivia_answered_at: null,
  };
}

function rating(n, stars = 4) {
  return {
    id: `rating-${n}`,
    user_id: USUARIO,
    stand_id: `stand-${n}`,
    stars,
    created_at: FECHA,
  };
}

function rango(desde, hasta) {
  return Array.from({ length: hasta - desde + 1 }, (_, i) => desde + i);
}

function ids(stands) {
  return stands.map((s) => s.id);
}

function esRatingError(code) {
  return (error) => {
    assert.ok(error instanceof RatingError, 'debe ser un RatingError');
    assert.equal(error.code, code);
    return true;
  };
}

// --- validateStars ---------------------------------------------------------

test('validateStars acepta 1, 2, 3, 4 y 5', () => {
  for (const nota of [1, 2, 3, 4, 5]) {
    assert.equal(validateStars(nota), true, `nota ${nota}`);
  }
});

test('validateStars rechaza 0, 6 y 3.5', () => {
  for (const nota of [0, 6, 3.5]) {
    assert.equal(validateStars(nota), false, `nota ${nota}`);
  }
});

// --- assertCanRate ---------------------------------------------------------

test('assertCanRate con nota fuera de rango lanza SCORE_OUT_OF_RANGE', () => {
  assert.throws(
    () => assertCanRate({ score: 0, stamp: stamp(1), existingRating: null }),
    esRatingError('SCORE_OUT_OF_RANGE'),
  );
});

test('assertCanRate sin sello lanza STAND_NOT_STAMPED', () => {
  assert.throws(
    () => assertCanRate({ score: 4, stamp: null, existingRating: null }),
    esRatingError('STAND_NOT_STAMPED'),
  );
});

test('assertCanRate con valoración previa lanza ALREADY_RATED', () => {
  assert.throws(
    () => assertCanRate({ score: 4, stamp: stamp(1), existingRating: rating(1) }),
    esRatingError('ALREADY_RATED'),
  );
});

test('assertCanRate comprueba primero la nota, después el sello y por último la valoración', () => {
  assert.throws(
    () => assertCanRate({ score: 6, stamp: null, existingRating: rating(1) }),
    esRatingError('SCORE_OUT_OF_RANGE'),
  );
  assert.throws(
    () => assertCanRate({ score: 4, stamp: null, existingRating: rating(1) }),
    esRatingError('STAND_NOT_STAMPED'),
  );
});

test('assertCanRate con nota válida, sello y sin valoración no lanza', () => {
  assert.doesNotThrow(() => assertCanRate({ score: 4, stamp: stamp(1), existingRating: null }));
});

// --- computePassport -------------------------------------------------------

test('computePassport con 0 estands da progreso 0 y sin recompensa', () => {
  const resumen = computePassport({ eventoId: EVENTO, stands: [], stamps: [], ratings: [] });
  assert.deepEqual(resumen.progreso, { conseguidos: 0, total: 0, porcentaje: 0, tramoActual: null, siguienteTramo: null });
  assert.equal(resumen.recompensaDesbloqueada, false);
  assert.equal(resumen.recompensasGanadas, 0);
});

test('computePassport con 8 estands y 3 sellados da 3 sellados, 5 pendientes y 37 %', () => {
  const resumen = computePassport({
    eventoId: EVENTO,
    stands: rango(1, 8).map((n) => stand(n)),
    stamps: [5, 2, 7].map((n) => stamp(n)),
    ratings: [],
  });
  // `sellados` en el orden de `stands`, no en el de los sellos.
  assert.deepEqual(ids(resumen.sellados), ['stand-2', 'stand-5', 'stand-7']);
  assert.deepEqual(ids(resumen.pendientes), ['stand-1', 'stand-3', 'stand-4', 'stand-6', 'stand-8']);
  assert.deepEqual(resumen.progreso, { conseguidos: 3, total: 8, porcentaje: 37, tramoActual: null, siguienteTramo: null });
});

test('computePassport ignora el sello de un estand de otro evento', () => {
  const resumen = computePassport({
    eventoId: EVENTO,
    stands: [stand(1), stand(2), stand(9, OTRO_EVENTO)],
    stamps: [stamp(1), stamp(9, OTRO_EVENTO)],
    ratings: [],
  });
  assert.deepEqual(ids(resumen.sellados), ['stand-1']);
  assert.deepEqual(ids(resumen.pendientes), ['stand-2']);
  assert.deepEqual(resumen.progreso, { conseguidos: 1, total: 2, porcentaje: 50, tramoActual: null, siguienteTramo: null });
});

test('computePassport excluye del progreso los estands borrados lógicamente', () => {
  const resumen = computePassport({
    eventoId: EVENTO,
    stands: [
      stand(1),
      { ...stand(2), deleted_at: '2026-12-01T10:00:00.000Z' },
    ],
    stamps: [stamp(1), stamp(2)],
    ratings: [],
  });
  assert.deepEqual(ids(resumen.sellados), ['stand-1']);
  assert.deepEqual(resumen.progreso, { conseguidos: 1, total: 1, porcentaje: 100, tramoActual: null, siguienteTramo: null });
});

test('computePassport cuenta una vez un sello duplicado del mismo estand', () => {
  const resumen = computePassport({
    eventoId: EVENTO,
    stands: [stand(1), stand(2)],
    stamps: [stamp(1), { ...stamp(1), id: 'stamp-1-bis' }],
    ratings: [],
  });
  assert.deepEqual(ids(resumen.sellados), ['stand-1']);
  assert.equal(resumen.progreso.conseguidos, 1);
});

test('computePassport con spinEveryN por defecto: 2 sellos no dan recompensa', () => {
  const resumen = computePassport({
    eventoId: EVENTO,
    stands: rango(1, 8).map((n) => stand(n)),
    stamps: rango(1, 2).map((n) => stamp(n)),
    ratings: [],
  });
  assert.equal(resumen.recompensasGanadas, 0);
  assert.equal(resumen.recompensaDesbloqueada, false);
});

test('computePassport con spinEveryN por defecto: 3 sellos dan 1 recompensa', () => {
  const resumen = computePassport({
    eventoId: EVENTO,
    stands: rango(1, 8).map((n) => stand(n)),
    stamps: rango(1, 3).map((n) => stamp(n)),
    ratings: [],
  });
  assert.equal(resumen.recompensasGanadas, 1);
  assert.equal(resumen.recompensaDesbloqueada, true);
});

test('computePassport con spinEveryN por defecto: 6 sellos dan 2 recompensas', () => {
  const resumen = computePassport({
    eventoId: EVENTO,
    stands: rango(1, 8).map((n) => stand(n)),
    stamps: rango(1, 6).map((n) => stamp(n)),
    ratings: [],
  });
  assert.equal(resumen.recompensasGanadas, 2);
  assert.equal(resumen.recompensaDesbloqueada, true);
});

test('computePassport con spinEveryN = 2 y 5 sellos da 2 recompensas', () => {
  const resumen = computePassport({
    eventoId: EVENTO,
    stands: rango(1, 8).map((n) => stand(n)),
    stamps: rango(1, 5).map((n) => stamp(n)),
    ratings: [],
    spinEveryN: 2,
  });
  assert.equal(resumen.recompensasGanadas, 2);
});

test('computePassport lanza RangeError si spinEveryN no es un entero ≥ 1', () => {
  for (const spinEveryN of [0, -1, 1.5]) {
    assert.throws(
      () =>
        computePassport({
          eventoId: EVENTO,
          stands: [stand(1)],
          stamps: [],
          ratings: [],
          spinEveryN,
        }),
      RangeError,
      `spinEveryN = ${spinEveryN}`,
    );
  }
});

test('computePassport con 3 sellados y 1 valorado deja 2 en sinValorar', () => {
  const resumen = computePassport({
    eventoId: EVENTO,
    stands: rango(1, 8).map((n) => stand(n)),
    stamps: rango(1, 3).map((n) => stamp(n)),
    ratings: [rating(2)],
  });
  assert.deepEqual(ids(resumen.sinValorar), ['stand-1', 'stand-3']);
});

test('computePassport ignora las valoraciones de estands de otro evento', () => {
  const resumen = computePassport({
    eventoId: EVENTO,
    stands: [stand(1), stand(9, OTRO_EVENTO)],
    stamps: [stamp(1), stamp(9, OTRO_EVENTO)],
    ratings: [rating(9)],
  });
  assert.deepEqual(ids(resumen.sellados), ['stand-1']);
  assert.deepEqual(ids(resumen.sinValorar), ['stand-1']);
});
