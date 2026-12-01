/**
 * Reglas de valoración de estands (Spec 10, US-10.2; Spec 04, US-04.1).
 * Sin imports de React Native ni Expo: se testea con Node (`tests/gamificationPassport.test.mjs`).
 * La nota es un entero de 1 a 5, exige sello previo y es inmutable: una por asistente y estand.
 */
import type { StarRating } from './events.ts';
import type { PassportStamp, StandRating } from './types.ts';

export type RatingErrorCode = 'SCORE_OUT_OF_RANGE' | 'STAND_NOT_STAMPED' | 'ALREADY_RATED';

const RATING_ERROR_MESSAGES: Record<RatingErrorCode, string> = {
  SCORE_OUT_OF_RANGE: 'La valoración debe ser un número entero de 1 a 5 estrellas.',
  STAND_NOT_STAMPED: 'Solo se puede valorar un estand que ya tiene sello.',
  ALREADY_RATED: 'Este estand ya está valorado y la valoración no se puede cambiar.',
};

export class RatingError extends Error {
  readonly code: RatingErrorCode;

  constructor(code: RatingErrorCode) {
    super(RATING_ERROR_MESSAGES[code]);
    this.name = 'RatingError';
    this.code = code;
  }
}

/** `true` si la nota es un entero de 1 a 5. */
export function validateStars(score: number): score is StarRating {
  return Number.isInteger(score) && score >= 1 && score <= 5;
}

export interface CanRateInput {
  score: number;
  stamp: PassportStamp | null;
  existingRating: StandRating | null;
}

/**
 * Lanza `RatingError` si no se puede valorar. Comprueba en este orden:
 * nota fuera de rango, estand sin sello y valoración previa.
 */
export function assertCanRate(
  input: CanRateInput,
): asserts input is { score: StarRating; stamp: PassportStamp; existingRating: null } {
  if (!validateStars(input.score)) throw new RatingError('SCORE_OUT_OF_RANGE');
  if (input.stamp === null) throw new RatingError('STAND_NOT_STAMPED');
  if (input.existingRating !== null) throw new RatingError('ALREADY_RATED');
}
