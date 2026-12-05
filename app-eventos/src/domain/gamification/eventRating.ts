/**
 * Reglas de la valoración del evento (Spec 14b, US-14b.5). Sin imports de React Native ni Expo:
 * se testea con Node (`tests/eventRating.test.mjs`). Una por persona y evento, inmutable, de 1 a
 * 5 estrellas, con comentario opcional de 500 caracteres como máximo y sin XP.
 */
import type { RolEvento } from '../auth/authTypes.ts';
import type { StarRating } from './events.ts';
import type { EventRating } from './ports.ts';
import { validateStars } from './rating.ts';

export const MAX_COMENTARIO = 500;

export type EventRatingErrorCode = 'SCORE_OUT_OF_RANGE' | 'COMMENT_TOO_LONG' | 'ROLE_NOT_ALLOWED' | 'ALREADY_RATED';

const EVENT_RATING_ERROR_MESSAGES: Record<EventRatingErrorCode, string> = {
  SCORE_OUT_OF_RANGE: 'La valoración debe ser un número entero de 1 a 5 estrellas.',
  COMMENT_TOO_LONG: `El comentario no puede superar los ${MAX_COMENTARIO} caracteres.`,
  ROLE_NOT_ALLOWED: 'Solo los asistentes, VIP y expositores pueden valorar el evento.',
  ALREADY_RATED: 'Ya has valorado este evento y la valoración no se puede cambiar.',
};

export class EventRatingError extends Error {
  readonly code: EventRatingErrorCode;

  constructor(code: EventRatingErrorCode) {
    super(EVENT_RATING_ERROR_MESSAGES[code]);
    this.name = 'EventRatingError';
    this.code = code;
  }
}

const ROLES_QUE_VALORAN: readonly RolEvento[] = ['ATTENDEE', 'VIP', 'EXHIBITOR'];

/** El `STAFF` (y el `ADMIN`, que no es miembro) no valoran el evento. */
export function puedeValorarEvento(rol: RolEvento | null | undefined): boolean {
  return rol != null && ROLES_QUE_VALORAN.includes(rol);
}

/** Caracteres como los ve la persona: un emoji cuenta como uno. */
export function contarCaracteres(texto: string): number {
  return [...texto].length;
}

/** Recorta el comentario; si queda vacío (o no hay), `null`. */
export function normalizarComentario(texto: string | null): string | null {
  const recortado = texto?.trim() ?? '';
  return recortado === '' ? null : recortado;
}

export interface CanRateEventInput {
  score: number;
  comment: string | null;
  rol: RolEvento | null;
  existing: EventRating | null;
}

/**
 * Lanza `EventRatingError` si no se puede valorar. Comprueba en este orden: rol, valoración
 * previa, nota y longitud del comentario (ya normalizado).
 */
export function assertCanRateEvent(input: CanRateEventInput): asserts input is CanRateEventInput & { score: StarRating } {
  if (!puedeValorarEvento(input.rol)) throw new EventRatingError('ROLE_NOT_ALLOWED');
  if (input.existing !== null) throw new EventRatingError('ALREADY_RATED');
  if (!validateStars(input.score)) throw new EventRatingError('SCORE_OUT_OF_RANGE');
  const comentario = normalizarComentario(input.comment);
  if (comentario !== null && contarCaracteres(comentario) > MAX_COMENTARIO) {
    throw new EventRatingError('COMMENT_TOO_LONG');
  }
}

/** Fase del evento según la fila local de `eventos`. */
export interface FaseEventoLocal {
  abierto_at: string | null;
  finalizado_at: string | null;
}

/**
 * Desde el pasaporte se valora con el evento abierto: `abierto_at` no nulo y `finalizado_at`
 * nulo. Sin fila local del evento no se ofrece. Tras finalizarse se valora desde el aviso.
 */
export function eventoAbiertoParaValorar(evento: FaseEventoLocal | null | undefined): boolean {
  return evento != null && evento.abierto_at !== null && evento.finalizado_at === null;
}
