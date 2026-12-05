/**
 * Sello de un estand (Spec 04, US-04.1; TASK-22). Lógica pura, sin React Native ni Expo.
 *
 * El primer escaneo de un estand crea un sello por asistente y estand (`UNIQUE (user_id,
 * stand_id)` en `user_stamps`) y suma +100 XP (`STAMP`). Escanearlo otra vez no crea nada.
 *
 * La Micro-Trivia de la US-04.1 está sustituida por el reto del stand (Spec 13, US-13.5): el sello
 * ya no consulta `stand_trivia` y siempre guarda `trivia_result = 'SKIPPED'`.
 */
import type {
  ClockPort,
  EventBusPort,
  GamificationRepositoryPort,
  GamificationStand,
  IdGeneratorPort,
} from './ports.ts';
import { desbloquearLogros } from './logrosConseguidos.ts';
import type { EventAchievement } from './logrosEvento.ts';
import type { IsoDateTime, PassportStamp, UUID, XpTransaction } from './types.ts';
import { BASE_XP, createXpTransaction } from './xpLedger.ts';

export type StampDecision = 'STAND_UNAVAILABLE' | 'ALREADY_STAMPED' | 'NEW_STAMP';

/** Estand sellado, tal y como lo necesita la pantalla. */
export interface StampedStand {
  id: UUID;
  name: string;
}

export type StampStandResult =
  /** `logros`: logros del estand conseguidos con este sello (Spec 12, US-12.5); no dan XP. */
  | {
      kind: 'NEW_STAMP';
      stand: StampedStand;
      stamp: PassportStamp;
      xp: XpTransaction;
      logros: EventAchievement[];
    }
  | { kind: 'ALREADY_STAMPED'; stand: StampedStand; stamp: PassportStamp }
  /** El estand no existe en local, está borrado o es de otro evento. */
  | { kind: 'STAND_UNAVAILABLE' };

export interface StampStandInput {
  userId: UUID;
  standId: UUID;
  /** Evento activo del asistente: solo se sellan estands de ese evento. */
  eventoId: UUID;
}

export interface StampStandDependencies {
  repository: GamificationRepositoryPort;
  ids: IdGeneratorPort;
  clock: ClockPort;
}

/** Qué hacer con un escaneo: el estand debe existir, no estar borrado y ser del evento. */
export function decideStamp(
  stand: GamificationStand | null,
  eventoId: UUID,
  existing: PassportStamp | null,
): StampDecision {
  if (!stand || stand.deleted_at || stand.evento_id !== eventoId) {
    return 'STAND_UNAVAILABLE';
  }
  return existing ? 'ALREADY_STAMPED' : 'NEW_STAMP';
}

/** Lo que pasaría al sellar, sin escribir nada (Spec 13: el reto se comprueba antes de sellar). */
export type StampPreview =
  | { kind: 'STAND_UNAVAILABLE' }
  | { kind: 'ALREADY_STAMPED'; stand: StampedStand }
  | { kind: 'CAN_STAMP'; stand: StampedStand };

export async function previewStamp(
  repository: Pick<GamificationRepositoryPort, 'getStand' | 'getStamp'>,
  input: StampStandInput,
): Promise<StampPreview> {
  const stand = await repository.getStand(input.standId);
  const existing = await repository.getStamp(input.userId, input.standId);
  const decision = decideStamp(stand, input.eventoId, existing);
  if (decision === 'STAND_UNAVAILABLE' || !stand) return { kind: 'STAND_UNAVAILABLE' };
  const stampedStand: StampedStand = { id: stand.id, name: stand.name };
  return decision === 'ALREADY_STAMPED'
    ? { kind: 'ALREADY_STAMPED', stand: stampedStand }
    : { kind: 'CAN_STAMP', stand: stampedStand };
}

/**
 * Sello nuevo sin multiplicador (la Spec 12 quitó el ×2 por zona y la ruleta aún no da el
 * ×1.5). Sin trivia (Spec 13, US-13.5): `trivia_result` es siempre `SKIPPED`.
 */
export function createStamp(input: {
  id: UUID;
  userId: UUID;
  standId: UUID;
  eventoId: UUID;
  scannedAt: IsoDateTime;
}): PassportStamp {
  return {
    id: input.id,
    user_id: input.userId,
    stand_id: input.standId,
    evento_id: input.eventoId,
    scanned_at: input.scannedAt,
    zone_level_at_scan: null,
    applied_multiplier: 1,
    trivia_result: 'SKIPPED',
    trivia_answered_at: null,
  };
}

/**
 * Sella un estand: en una sola transacción guarda el sello, su transacción `STAMP` y los logros
 * del estand (Spec 12), todo con `synced = 0`. Si ya estaba sellado devuelve el sello existente sin escribir nada.
 */
export async function stampStand(
  deps: StampStandDependencies,
  input: StampStandInput,
): Promise<StampStandResult> {
  return deps.repository.withTransaction(() => sellarDentroDeTransaccion(deps, input));
}

/**
 * Cuerpo de `stampStand` sin abrir transacción: lo reutiliza `completarReto` (Spec 13) para
 * cerrar el intento y sellar en la misma transacción.
 */
export async function sellarDentroDeTransaccion(
  deps: StampStandDependencies,
  input: StampStandInput,
): Promise<StampStandResult> {
  const { repository, ids, clock } = deps;
  const stand = await repository.getStand(input.standId);
  const existing = await repository.getStamp(input.userId, input.standId);
  const decision = decideStamp(stand, input.eventoId, existing);

  if (decision === 'STAND_UNAVAILABLE' || !stand) {
    return { kind: 'STAND_UNAVAILABLE' };
  }
  const stampedStand: StampedStand = { id: stand.id, name: stand.name };
  if (decision === 'ALREADY_STAMPED' && existing) {
    return { kind: 'ALREADY_STAMPED', stand: stampedStand, stamp: existing };
  }

  const scannedAt = clock.now().toISOString();
  const stamp = createStamp({
    id: ids.uuid(),
    userId: input.userId,
    standId: stand.id,
    eventoId: input.eventoId,
    scannedAt,
  });
  const faction = await repository.getAttendeeFaction(input.userId, input.eventoId);
  const xp = createXpTransaction({
    id: ids.uuid(),
    userId: input.userId,
    factionId: faction?.faction_id ?? null,
    eventoId: input.eventoId,
    sourceType: 'STAMP',
    referenceId: stamp.id,
    baseXp: BASE_XP.STAMP,
    multiplier: stamp.applied_multiplier,
    createdAt: scannedAt,
  });

  await repository.insertStamp(stamp);
  await repository.insertXpTransaction(xp);
  const logros = await desbloquearLogros(
    { repository, ids },
    { userId: input.userId, origen: { tipo: 'STAND', id: stand.id }, unlockedAt: scannedAt },
  );
  return { kind: 'NEW_STAMP', stand: stampedStand, stamp, xp, logros };
}

/**
 * Avisa de un sello nuevo (Spec 13, US-13.7): publica `HapticFeedbackRequested` con
 * `STAMP_SUCCESS`. Se llama una sola vez por `NEW_STAMP`, con reto o sin él, antes del aviso de
 * logros. La vibración en pantalla la da quien sella; el evento es para otros consumidores.
 */
export function anunciarSelloConseguido(bus: Pick<EventBusPort, 'publish'>, clock: ClockPort): void {
  bus.publish('HapticFeedbackRequested', {
    v: 1,
    kind: 'STAMP_SUCCESS',
    requestedAt: clock.now().toISOString(),
  });
}
