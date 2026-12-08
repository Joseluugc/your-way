/**
 * Logros configurables de stands y salas (Spec 12, US-12.4 y US-12.5). Cada logro es de un stand
 * o de una sala, nunca de los dos; se dan una sola vez por persona y no dan XP.
 * Lógica pura, sin React Native ni Expo: los tests la ejecutan con Node.
 */
import type { UUID } from '../map/mapTypes';

/**
 * Logros retirados de la app (Spec 17). No se muestran ni se bajan aunque el servidor o un seed
 * local anterior aún los tengan activos:
 * - `d8…02` «Invitado VIP» (hasta que los organizadores apliquen la migración 0023);
 * - `d8…05` «Socio estratégico», de Lounge Partners, que está en la sala VIP (lo sembró un seed
 *   local de desarrollo que no llegó al servidor).
 */
export const LOGROS_RETIRADOS: readonly string[] = [
  'd8000000-0000-4000-8000-000000000002',
  'd8000000-0000-4000-8000-000000000005',
];

export const LIMITES_LOGRO = { nombreMax: 60, descripcionMax: 200 } as const;

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** `event_achievements`: logro de un stand (`stand_id`) o de una sala (`zone_id`). */
export interface EventAchievement {
  id: UUID;
  evento_id: UUID;
  stand_id: UUID | null;
  zone_id: UUID | null;
  nombre: string;
  descripcion: string | null;
}

/** Logro con los metadatos de su fila, tal como se sube o se baja. */
export interface LogroSincronizable extends EventAchievement {
  updated_at: string;
  deleted_at: string | null;
}

/** Stand o sala al que pertenecen los logros que se editan. */
export type OrigenLogro = { tipo: 'STAND'; id: UUID } | { tipo: 'SALA'; id: UUID };

/** Logro tal como lo escribe el `STAFF` en el formulario; sin `id` si es nuevo. */
export interface BorradorLogro {
  id?: UUID;
  nombre: string;
  descripcion: string;
}

export class LogroError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LogroError';
  }
}

/** Recorta los textos; una descripción vacía se guarda como `null`. */
export function normalizarLogro(logro: EventAchievement): EventAchievement {
  const descripcion = logro.descripcion?.trim() ?? '';
  return { ...logro, nombre: logro.nombre.trim(), descripcion: descripcion === '' ? null : descripcion };
}

/** Lanza `LogroError` si el logro (ya normalizado) no es válido. */
export function validarLogro(logro: EventAchievement): void {
  if (!UUID_V4.test(logro.id) || !UUID_V4.test(logro.evento_id)) {
    throw new LogroError('El identificador del logro no es válido.');
  }
  if ((logro.stand_id === null) === (logro.zone_id === null)) {
    throw new LogroError('Un logro es de un stand o de una sala, no de los dos.');
  }
  const origen = logro.stand_id ?? logro.zone_id;
  if (origen === null || !UUID_V4.test(origen)) {
    throw new LogroError('El stand o la sala del logro no es válido.');
  }
  if (logro.nombre.length === 0) {
    throw new LogroError('Escribe un nombre para el logro.');
  }
  if (logro.nombre.length > LIMITES_LOGRO.nombreMax) {
    throw new LogroError(`El nombre del logro no puede superar los ${LIMITES_LOGRO.nombreMax} caracteres.`);
  }
  if (logro.descripcion !== null && logro.descripcion.length > LIMITES_LOGRO.descripcionMax) {
    throw new LogroError(
      `La descripción del logro no puede superar los ${LIMITES_LOGRO.descripcionMax} caracteres.`,
    );
  }
}

/** Logros activos de un stand o de una sala. */
export function logrosDeOrigen(
  logros: readonly EventAchievement[],
  origen: OrigenLogro,
): EventAchievement[] {
  return logros.filter((logro) =>
    origen.tipo === 'STAND' ? logro.stand_id === origen.id : logro.zone_id === origen.id,
  );
}

export interface CambiosLogros {
  /** Logros nuevos o editados, ya normalizados y validados. */
  guardar: EventAchievement[];
  /** Ids de los logros que se quitan (borrado lógico). */
  quitar: UUID[];
}

/**
 * Compara los logros actuales del stand o la sala con los del formulario. Valida todos antes de
 * devolver nada (lanza `LogroError` con el primero inválido), para no guardar a medias. Los que
 * no cambian no se tocan; quitar uno no retira los ya conseguidos.
 */
export function calcularCambiosLogros(
  actuales: readonly EventAchievement[],
  borradores: readonly BorradorLogro[],
  origen: OrigenLogro,
  eventoId: UUID,
  generarId: () => UUID,
): CambiosLogros {
  const delOrigen = logrosDeOrigen(actuales, origen);
  const porId = new Map(delOrigen.map((logro) => [logro.id, logro]));
  const guardar: EventAchievement[] = [];
  const conservados = new Set<UUID>();

  for (const borrador of borradores) {
    const anterior = borrador.id ? porId.get(borrador.id) : undefined;
    const logro = normalizarLogro({
      id: anterior?.id ?? generarId(),
      evento_id: eventoId,
      stand_id: origen.tipo === 'STAND' ? origen.id : null,
      zone_id: origen.tipo === 'SALA' ? origen.id : null,
      nombre: borrador.nombre,
      descripcion: borrador.descripcion,
    });
    validarLogro(logro);
    if (anterior) {
      conservados.add(anterior.id);
      if (anterior.nombre === logro.nombre && anterior.descripcion === logro.descripcion) continue;
    }
    guardar.push(logro);
  }

  const quitar = delOrigen.filter((logro) => !conservados.has(logro.id)).map((logro) => logro.id);
  return { guardar, quitar };
}
