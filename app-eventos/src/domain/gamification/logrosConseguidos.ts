/**
 * Conseguir los logros configurables de stands y salas (Spec 12, US-12.5; TASK-42).
 * Lógica pura, sin React Native ni Expo: los tests la ejecutan con Node.
 *
 * - Logro de stand: se consigue al crear el sello (dentro de la transacción del sello).
 * - Logro de sala: se consigue al registrarse un `ENTRY` válido (`ZoneEntryRegistered`).
 * Cada logro se da una sola vez por persona: `INSERT OR IGNORE` sobre el índice único
 * `(user_id, achievement_id)`. No dan XP: nunca escriben en `xp_transactions`.
 */
import type { EventAchievement, OrigenLogro } from './logrosEvento.ts';
import type { ClockPort, EventBusPort, IdGeneratorPort } from './ports.ts';
import type { IsoDateTime, UserAchievement, UUID } from './types.ts';

/** Persistencia que necesita el desbloqueo. La implementa `GamificationRepository`. */
export interface LogrosConseguidosPort {
  /** Logros activos (sin `deleted_at`) del stand o la sala, si el origen no está borrado. */
  listLogrosActivosDeOrigen(origen: OrigenLogro): Promise<EventAchievement[]>;
  /** Inserta con `synced = 0` si la persona aún no tiene ese logro. Devuelve si se insertó. */
  insertUserAchievement(row: UserAchievement): Promise<boolean>;
}

export interface DesbloquearLogrosDeps {
  repository: LogrosConseguidosPort;
  ids: IdGeneratorPort;
}

/**
 * Da a `userId` los logros del stand o la sala que aún no tenía y devuelve solo esos. No abre
 * transacción: el sello la abre fuera y la entrada en sala usa `desbloquearLogrosDeSala`.
 */
export async function desbloquearLogros(
  deps: DesbloquearLogrosDeps,
  input: { userId: UUID; origen: OrigenLogro; unlockedAt: IsoDateTime },
): Promise<EventAchievement[]> {
  const logros = await deps.repository.listLogrosActivosDeOrigen(input.origen);
  const nuevos: EventAchievement[] = [];
  for (const logro of logros) {
    const insertado = await deps.repository.insertUserAchievement({
      id: deps.ids.uuid(),
      user_id: input.userId,
      evento_id: logro.evento_id,
      code: null,
      achievement_id: logro.id,
      unlocked_at: input.unlockedAt,
    });
    if (insertado) nuevos.push(logro);
  }
  return nuevos;
}

/** Persistencia de la reconciliación. La implementa `GamificationRepository`. */
export interface ReconciliarLogrosPort extends Pick<LogrosConseguidosPort, 'insertUserAchievement'> {
  /**
   * Logros activos de los estands activos del evento que la persona ya tiene sellados y que aún
   * no ha conseguido.
   */
  listLogrosDeEstandsSellados(userId: UUID, eventoId: UUID): Promise<EventAchievement[]>;
}

/**
 * Da los logros de estand que faltan a partir de los sellos ya guardados (Spec 17): un logro
 * creado después del sello, o que llegó al móvil con el mapa después, también se consigue. Cada
 * logro sigue dándose una sola vez (`INSERT OR IGNORE`); una segunda pasada no inserta nada.
 * Devuelve los logros nuevos, para anunciarlos.
 */
export async function reconciliarLogrosDeSellos(
  deps: { repository: ReconciliarLogrosPort; ids: IdGeneratorPort },
  input: { userId: UUID; eventoId: UUID; ahora: IsoDateTime },
): Promise<EventAchievement[]> {
  const faltan = await deps.repository.listLogrosDeEstandsSellados(input.userId, input.eventoId);
  const nuevos: EventAchievement[] = [];
  for (const logro of faltan) {
    const insertado = await deps.repository.insertUserAchievement({
      id: deps.ids.uuid(),
      user_id: input.userId,
      evento_id: logro.evento_id,
      code: null,
      achievement_id: logro.id,
      unlocked_at: input.ahora,
    });
    if (insertado) nuevos.push(logro);
  }
  return nuevos;
}

/** Sala escaneada por el asistente (Spec 17). */
export interface SalaVisitada {
  id: UUID;
  name: string;
  /** Las salas VIP no tienen logros ni pegatina. */
  vip: boolean;
}

/** Persistencia de la visita a una sala. La implementa `GamificationRepository`. */
export interface VisitaSalaPort extends LogrosConseguidosPort {
  /** Sala activa del evento, o `null` si no está en el móvil, se borró o es de otro evento. */
  getSalaDelEvento(zoneId: UUID, eventoId: UUID): Promise<SalaVisitada | null>;
  withTransaction<T>(operation: () => Promise<T>): Promise<T>;
}

export type ResultadoVisitaSala =
  | { kind: 'SALA_NO_DISPONIBLE' }
  /** La sala no tiene logros (o es VIP): no se guarda nada. */
  | { kind: 'SALA_SIN_LOGROS'; sala: SalaVisitada }
  /** `nuevos`: los conseguidos ahora; vacío si ya los tenía todos. */
  | { kind: 'SALA_VISITADA'; sala: SalaVisitada; nuevos: EventAchievement[] };

/**
 * El asistente escanea la pegatina de una sala (Spec 17): consigue en una transacción los logros
 * de la sala que aún no tenía. Sin sello y sin red; se suben con `syncGamification`.
 */
export async function visitarSala(
  deps: { repository: VisitaSalaPort; ids: IdGeneratorPort },
  input: { userId: UUID; eventoId: UUID; zoneId: UUID; at: IsoDateTime },
): Promise<ResultadoVisitaSala> {
  const sala = await deps.repository.getSalaDelEvento(input.zoneId, input.eventoId);
  if (!sala) return { kind: 'SALA_NO_DISPONIBLE' };
  if (sala.vip) return { kind: 'SALA_SIN_LOGROS', sala };
  const origen = { tipo: 'SALA' as const, id: sala.id };
  if ((await deps.repository.listLogrosActivosDeOrigen(origen)).length === 0) {
    return { kind: 'SALA_SIN_LOGROS', sala };
  }
  const nuevos = await deps.repository.withTransaction(() =>
    desbloquearLogros(deps, { userId: input.userId, origen, unlockedAt: input.at }),
  );
  return { kind: 'SALA_VISITADA', sala, nuevos };
}

/** Avisa (vibración) de que se ha conseguido al menos un logro. */
export function anunciarLogrosConseguidos(
  bus: Pick<EventBusPort, 'publish'>,
  clock: ClockPort,
  logros: readonly EventAchievement[],
): void {
  if (logros.length === 0) return;
  bus.publish('HapticFeedbackRequested', {
    v: 1,
    kind: 'ACHIEVEMENT_UNLOCKED',
    requestedAt: clock.now().toISOString(),
  });
}

/**
 * Entrada válida en una sala: en una transacción da sus logros a quien entra y, si consiguió
 * alguno, lo anuncia. Volver a entrar no crea filas nuevas.
 */
export async function desbloquearLogrosDeSala(
  deps: DesbloquearLogrosDeps & {
    repository: { withTransaction<T>(operation: () => Promise<T>): Promise<T> };
    bus: Pick<EventBusPort, 'publish'>;
    clock: ClockPort;
  },
  entrada: { userId: UUID; zoneId: UUID; registeredAt: IsoDateTime },
): Promise<EventAchievement[]> {
  const nuevos = await deps.repository.withTransaction(() =>
    desbloquearLogros(deps, {
      userId: entrada.userId,
      origen: { tipo: 'SALA', id: entrada.zoneId },
      unlockedAt: entrada.registeredAt,
    }),
  );
  anunciarLogrosConseguidos(deps.bus, deps.clock, nuevos);
  return nuevos;
}

/** Logros del evento para el pasaporte: los conseguidos y los que faltan. */
export interface LogrosPasaporte {
  conseguidos: (EventAchievement & { unlocked_at: IsoDateTime })[];
  pendientes: EventAchievement[];
}

/**
 * `activos`: logros vigentes del evento. `conseguidos`: los que tiene la persona, aunque después
 * se quitaran (quitar un logro no retira los ya conseguidos), ordenados del más reciente al más
 * antiguo. Los pendientes son los activos que aún no tiene.
 */
export function logrosDelPasaporte(
  activos: readonly EventAchievement[],
  conseguidos: readonly (EventAchievement & { unlocked_at: IsoDateTime })[],
): LogrosPasaporte {
  const idsConseguidos = new Set(conseguidos.map((logro) => logro.id));
  return {
    conseguidos: [...conseguidos].sort((a, b) => b.unlocked_at.localeCompare(a.unlocked_at)),
    pendientes: activos.filter((logro) => !idsConseguidos.has(logro.id)),
  };
}
