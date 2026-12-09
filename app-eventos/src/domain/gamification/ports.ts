/**
 * Puertos del módulo de Gamificación. Los implementan `src/database/` (SQLite),
 * `src/sync/` (Supabase), `src/lib/` (reloj, aleatoriedad, ids) y el bus de eventos.
 */
import type { EventBus } from '../events/eventBus.ts';
import type { RetoIntento } from '../retos/sincronizacion.ts';
import type { GamificationEventMap, StarRating } from './events.ts';
import type { LogrosConseguidosPort } from './logrosConseguidos.ts';
import type {
  AttendeeFaction,
  Faction,
  GamificationConfig,
  IsoDateTime,
  PassportStamp,
  PendingStandRating,
  RouletteReward,
  RouletteSpin,
  SpinStatus,
  StandRating,
  StandTrivia,
  TriviaResult,
  UserAchievement,
  UUID,
  XpTransaction,
} from './types.ts';

/** Reloj inyectable: los casos de uso nunca llaman a `new Date()` directamente. */
export interface ClockPort {
  now(): Date;
}

/** Fuente de aleatoriedad inyectable (ruleta). */
export interface RandomPort {
  /** Número en [0, 1). */
  next(): number;
}

/** Generador de identificadores: UUID v4 creados en el cliente (sync idempotente, research.md R6). */
export interface IdGeneratorPort {
  uuid(): string;
}

/** Bus de eventos tipado con los eventos del módulo (contracts/domain-events.md). */
export type EventBusPort = EventBus<GamificationEventMap>;

/** Vista mínima de un estand que necesita la gamificación. */
export interface GamificationStand {
  id: UUID;
  name: string;
  /** `null` en estands antiguos sin evento asociado. */
  evento_id: UUID | null;
  deleted_at?: string | null;
}

/** Vista mínima de un evento que necesita la gamificación. */
export interface GamificationEvento {
  id: UUID;
  titulo: string;
  fecha_inicio: string;
  fecha_fin: string;
}

/** Tablas que se suben al servidor y llevan la marca local `synced`. */
export type SyncableGamificationTable =
  | 'attendee_factions'
  | 'user_stamps'
  | 'stand_ratings'
  | 'user_achievements'
  | 'roulette_spins'
  | 'xp_transactions'
  | 'event_ratings'
  | 'reto_intentos';

/** Fila de `event_ratings` (Spec 14a). `comment` ya recortado: nunca cadena vacía. */
export interface EventRating {
  id: UUID;
  evento_id: UUID;
  user_id: UUID;
  stars: StarRating;
  comment: string | null;
  created_at: IsoDateTime;
}

/**
 * Resultado por fila de una subida (Spec 14a). Las filas que no aparecen en ninguna lista
 * (error de red, 23503…) siguen pendientes para el siguiente intento.
 */
export interface UploadResult {
  /** Insertadas o ya existentes en el servidor (23505 / `ON CONFLICT DO NOTHING`). */
  confirmed: UUID[];
  /** Rechazadas para siempre por RLS (42501) o por un `CHECK` (23514): no se reintentan. */
  discarded: { id: UUID; code: string }[];
}

/**
 * Persistencia local del módulo (SQLite). Toda escritura deja la fila con `synced = 0`;
 * solo `markSynced` la pasa a `1`.
 */
export interface GamificationRepositoryPort extends LogrosConseguidosPort {
  /** Ejecuta `operation` en una transacción: si lanza, no se persiste nada. */
  withTransaction<T>(operation: () => Promise<T>): Promise<T>;

  getStand(standId: UUID): Promise<GamificationStand | null>;
  getEvento(eventoId: UUID): Promise<GamificationEvento | null>;
  getAttendeeFaction(userId: UUID, eventoId: UUID): Promise<AttendeeFaction | null>;

  getStamp(userId: UUID, standId: UUID): Promise<PassportStamp | null>;
  listStamps(userId: UUID, eventoId: UUID): Promise<PassportStamp[]>;
  insertStamp(stamp: PassportStamp): Promise<void>;

  getRating(userId: UUID, standId: UUID): Promise<StandRating | null>;
  insertRating(rating: StandRating): Promise<void>;
  /** Valoraciones del asistente en los estands del evento. */
  listRatings(userId: UUID, eventoId: UUID): Promise<StandRating[]>;

  /** Inserta si no existe la clave `(source_type, reference_id)`. Devuelve si se insertó. */
  insertXpTransaction(transaction: XpTransaction): Promise<boolean>;

  /** Stands del evento sin borrar (base del porcentaje de «Crítico de stands», Spec 14b). */
  countActiveStands(eventoId: UUID): Promise<number>;
  /** Insignias del asistente en el evento. */
  listAchievements(userId: UUID, eventoId: UUID): Promise<UserAchievement[]>;
  /** `INSERT OR IGNORE` con `synced = 0`. Devuelve si se insertó. */
  insertAchievement(achievement: UserAchievement): Promise<boolean>;

  sumXp(userId: UUID, eventoId: UUID): Promise<number>;


  /** Configuración del evento o los valores por defecto si no hay fila (o es inválida). */
  getConfig(eventoId: UUID): Promise<GamificationConfig>;
  listPendingAttendeeFactions(): Promise<AttendeeFaction[]>;
  listPendingStamps(): Promise<PassportStamp[]>;
  listPendingRatings(): Promise<PendingStandRating[]>;
  listPendingAchievements(): Promise<UserAchievement[]>;
  listPendingSpins(): Promise<RouletteSpin[]>;
  listPendingXpTransactions(): Promise<XpTransaction[]>;
  markSynced(table: SyncableGamificationTable, ids: readonly UUID[]): Promise<void>;

  /** Valoraciones del evento con `synced = 0` (Spec 14a). */
  listPendingEventRatings(): Promise<EventRating[]>;
  /** Valoración propia del evento (Spec 14b, US-14b.5); `null` si aún no lo ha valorado. */
  getEventRating(userId: UUID, eventoId: UUID): Promise<EventRating | null>;
  /** Inserta la valoración propia con `synced = 0`; falla con `UNIQUE` si ya existe. */
  insertEventRating(rating: EventRating): Promise<void>;
  /** Intentos de reto cerrados (`en_curso = 0`) con `synced = 0` (Spec 13). */
  listPendingRetoIntentos(): Promise<RetoIntento[]>;
  /** Logros conseguidos bajados del servidor: `INSERT OR IGNORE` con `synced = 1` (Spec 12). */
  insertDownloadedUserAchievements(rows: readonly UserAchievement[]): Promise<void>;
  /**
   * Sellos propios bajados del servidor (Spec 17): `INSERT OR IGNORE` con `synced = 1`. Omite los
   * de estands que aún no están en el móvil; no pisa un sello local de la misma pareja.
   */
  insertDownloadedUserStamps(rows: readonly RemoteUserStamp[]): Promise<void>;
  /** `INSERT OR IGNORE` con `synced = 1` (filas bajadas por el organizador). */
  insertDownloadedEventRatings(rows: readonly EventRating[]): Promise<void>;
  /** Borra y vuelve a insertar el ranking del evento y fija `local_sync_state`, en una transacción. */
  replaceRankingCache(
    eventoId: UUID,
    rows: readonly RemoteStandRankingRow[],
    syncedAt: IsoDateTime,
  ): Promise<void>;
}

/** Resolución de la trivia de un sello que ya se subió con `PENDING`. */
export interface StampTriviaUpdate {
  id: UUID;
  trivia_result: Exclude<TriviaResult, 'PENDING'>;
  trivia_answered_at: IsoDateTime | null;
}

/** Avance de estado de una tirada (el estado solo avanza: PENDING < SPUN < CONSUMED/CLAIMED). */
export interface RouletteSpinStatusUpdate {
  id: UUID;
  status: SpinStatus;
  reward_type: RouletteReward | null;
  spun_at: IsoDateTime | null;
  resolved_at: IsoDateTime | null;
}

/** Fila de la RPC remota `ranking_stands` (Spec 14a; antes, la view `stand_ranking`). */
export interface RemoteStandRankingRow {
  evento_id: UUID;
  stand_id: UUID;
  bayesian_score: number;
  average_stars: number | null;
  rating_count: number;
  stamp_count: number;
}

/** Fila de la view remota `faction_scores`. */
export interface RemoteFactionScoreRow {
  evento_id: UUID;
  faction_id: UUID;
  total_xp: number;
  member_count: number;
}

/**
 * Servidor central de la gamificación (contracts/supabase-sync.md).
 * Las subidas son idempotentes (`INSERT … ON CONFLICT DO NOTHING` por clave natural):
 * repetirlas tras un fallo no duplica nada. Las filas nunca llevan `synced`.
 */
export interface GamificationRemotePort {
  uploadAttendeeFactions(rows: readonly AttendeeFaction[]): Promise<void>;
  /**
   * Sellos (Spec 12, US-12.7): `ON CONFLICT (user_id, stand_id) DO NOTHING`. Sin `evento_id`
   * fiable: lo corrige un trigger a partir del estand. El premio de salida los cuenta en el servidor.
   */
  uploadUserStamps(rows: readonly PassportStamp[]): Promise<UploadResult>;
  /** Solo actualiza filas remotas que siguen en `PENDING`. */
  updateStampTrivia(rows: readonly StampTriviaUpdate[]): Promise<void>;
  /** Sin `evento_id`: lo fija un trigger del servidor a partir del estand (Spec 14a). */
  uploadStandRatings(rows: readonly StandRating[]): Promise<UploadResult>;
  uploadEventRatings(rows: readonly EventRating[]): Promise<UploadResult>;
  /** Intentos de reto (Spec 13): `INSERT … ON CONFLICT (id) DO NOTHING`, sin UPDATE. */
  uploadRetoIntentos(rows: readonly RetoIntento[]): Promise<UploadResult>;
  /**
   * `ON CONFLICT (id) DO NOTHING`. Si otro móvil ya subió el mismo logro de la misma persona
   * (otro `id`), el índice único `(user_id, achievement_id)` responde 23505: confirmada.
   */
  uploadUserAchievements(rows: readonly UserAchievement[]): Promise<UploadResult>;
  /** Logros configurables conseguidos por la persona en el evento (Spec 12, US-12.5). */
  downloadUserAchievements(userId: UUID, eventoId: UUID): Promise<UserAchievement[]>;
  /** Sellos propios en el evento (Spec 17): la RLS de la 0017 deja leer los de uno mismo. */
  downloadUserStamps(userId: UUID, eventoId: UUID): Promise<RemoteUserStamp[]>;
  uploadRouletteSpins(rows: readonly RouletteSpin[]): Promise<void>;
  updateRouletteSpinStatus(rows: readonly RouletteSpinStatusUpdate[]): Promise<void>;
  /** Siempre la última subida: referencia a las filas anteriores. */
  uploadXpTransactions(rows: readonly XpTransaction[]): Promise<void>;

  downloadFactions(eventoId: UUID): Promise<Faction[]>;
  downloadStandTrivia(eventoId: UUID): Promise<StandTrivia[]>;
  downloadConfig(eventoId: UUID): Promise<GamificationConfig | null>;
  /** RPC `ranking_stands`: media de cada estand sin exponer quién votó qué. */
  downloadStandRanking(eventoId: UUID): Promise<RemoteStandRankingRow[]>;
  /** Todas las valoraciones del evento; RLS solo se las da al ADMIN organizador. */
  downloadEventRatings(eventoId: UUID): Promise<EventRating[]>;
  downloadFactionScores(eventoId: UUID): Promise<RemoteFactionScoreRow[]>;
}

/**
 * Parte del servidor que usa hoy `syncGamification`: sellos y logros configurables conseguidos
 * (Spec 12), valoraciones (Spec 14a) e intentos de reto (Spec 13).
 */
export type RatingsRemotePort = Pick<
  GamificationRemotePort,
  | 'uploadUserStamps'
  | 'uploadStandRatings'
  | 'uploadEventRatings'
  | 'uploadRetoIntentos'
  | 'uploadUserAchievements'
  | 'downloadUserAchievements'
  | 'downloadUserStamps'
  | 'downloadStandRanking'
  | 'downloadEventRatings'
>;

/**
 * Puerto de consulta, de solo lectura, para la pantalla de Ranking y el Dashboard de
 * organización (contracts/ranking-projection-port.md). Nunca accede a la red.
 */

export interface StandRankingEntry {
  standId: string;
  standName: string;
  position: number;        // 1-based
  bayesianScore: number;   // 0..5, 2 decimales
  averageStars: number | null;
  ratingCount: number;
  stampCount: number;
}

export interface FactionScore {
  factionId: string;
  name: string;
  colorHex: string;
  totalXp: number;
  memberCount: number;
}

export interface IRankingProjectionPort {
  getStandRanking(eventoId: string): Promise<StandRankingEntry[]>;
  getFactionScores(eventoId: string): Promise<FactionScore[]>;
  /** Hora de la última proyección bajada del servidor; null si nunca se ha sincronizado. */
  getLastUpdatedAt(eventoId: string): Promise<string | null>;
}

/** Sello propio tal como lo devuelve el servidor (Spec 17). */
export interface RemoteUserStamp {
  id: UUID;
  user_id: UUID;
  stand_id: UUID;
  evento_id: UUID;
  scanned_at: IsoDateTime;
}
