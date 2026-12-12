import { getMapSnapshot, type MapRepositoryPort } from './getMapSnapshot.ts';
import type { AccessLog, MapSnapshot, Stand, Zone } from './mapTypes';
import type { RetoSincronizable } from '../retos/sincronizacion.ts';
import type { LogroSincronizable } from '../gamification/logrosEvento.ts';
import type { TramoSincronizable } from '../gamification/premios.ts';

export interface RemoteMapSnapshot {
  stands: Stand[];
  zones: Zone[];
  access_logs: AccessLog[];
  users: MapSyncUser[];
  /**
   * Retos de los stands (Spec 13), incluidos los quitados. `undefined` si el servidor aún no
   * tiene la tabla `stand_retos`: los retos locales no se tocan.
   */
  stand_retos?: RetoSincronizable[];
  /**
   * Logros de stands y salas (Spec 12), incluidos los quitados. `undefined` si el servidor aún no
   * tiene la tabla `event_achievements`: los logros locales no se tocan.
   */
  event_achievements?: LogroSincronizable[];
  /**
   * Tramos de premio (Spec 12, TASK-44), incluidos los quitados. `undefined` si el servidor aún
   * no tiene la tabla `prize_tiers`: los tramos locales no se tocan.
   */
  prize_tiers?: TramoSincronizable[];
  /**
   * Spec 15 (US-15.7): miembros activos de cada evento que gestiona quien sincroniza (`STAFF` o
   * `ADMIN` organizador), para que la puerta los reconozca sin red. La lista de cada evento está
   * completa: quien ya no aparece deja de ser miembro en local. `undefined` si no gestiona ningún
   * evento o el servidor aún no tiene la RPC.
   */
  miembros_gestionados?: MiembrosDeEvento[];
}

export interface MiembrosDeEvento {
  evento_id: string;
  miembros: MapSyncUser[];
}

/** Persona relacionada con el plano. Ninguna bajada trae su empresa ni su LinkedIn (Spec 15). */
export interface MapSyncUser {
  id: string;
  name: string;
  email: string;
  role: 'ATTENDEE' | 'VIP' | 'STAFF' | 'EXHIBITOR';
  created_at: string | null;
  /** Evento del que es miembro activo (el de su `role`), o `null` si la RLS no lo devuelve. */
  evento_id: string | null;
}

export interface MapRemoteDataSource {
  fetchSnapshot(): Promise<RemoteMapSnapshot>;
  upsertStands(stands: readonly Stand[]): Promise<void>;
  upsertZones?(zones: readonly Zone[]): Promise<void>;
  /** Spec 13: upsert por `id` de los retos pendientes (también los quitados). */
  upsertRetos?(retos: readonly RetoSincronizable[]): Promise<void>;
  /** Spec 12: upsert por `id` de los logros pendientes (también los quitados). */
  upsertLogros?(logros: readonly LogroSincronizable[]): Promise<void>;
  /**
   * Spec 12 (TASK-44): sube los tramos pendientes, primero los quitados (la unicidad remota por
   * porcentaje solo cuenta los activos). Devuelve los ids que el servidor rechazó por repetir el
   * porcentaje de otro tramo activo: siguen `PENDING`.
   */
  upsertTramos?(tramos: readonly TramoSincronizable[]): Promise<readonly string[]>;
}

export interface MapSyncRepositoryPort extends MapRepositoryPort {
  getPendingStands(eventId?: string | null): Promise<Stand[]>;
  markStandSynced(stand: Stand): Promise<void>;
  getPendingZones(eventId?: string | null): Promise<Zone[]>;
  markZoneSynced(zone: Zone): Promise<void>;
  /** Spec 13: retos `PENDING` del evento. Opcional para los repositorios sin retos. */
  getPendingRetos?(eventId: string): Promise<RetoSincronizable[]>;
  markRetoSynced?(reto: RetoSincronizable): Promise<void>;
  /** Spec 12: logros `PENDING` del evento. Opcional para los repositorios sin logros. */
  getPendingLogros?(eventId: string): Promise<LogroSincronizable[]>;
  markLogroSynced?(logro: LogroSincronizable): Promise<void>;
  /** Spec 12 (TASK-44): tramos de premio `PENDING` del evento. */
  getPendingTramos?(eventId: string): Promise<TramoSincronizable[]>;
  markTramoSynced?(tramo: TramoSincronizable): Promise<void>;
  applyRemoteSnapshot(snapshot: RemoteMapSnapshot, syncedAt: string): Promise<void>;
}

export interface SyncMapAndOccupancyResult {
  snapshot: MapSnapshot;
  source: 'local' | 'remote';
  is_real_time: false;
}

export interface MapSyncIdentity {
  userId: string;
  esOrganizador: boolean;
}

export async function syncMapAndOccupancy(
  repository: MapSyncRepositoryPort,
  remoteDataSource: MapRemoteDataSource,
  isOnline: boolean,
  syncedAt?: string,
  eventId?: string | null,
  identity?: MapSyncIdentity,
): Promise<SyncMapAndOccupancyResult> {
  if (!isOnline) {
    return {
      snapshot: await getMapSnapshot(repository, eventId),
      source: 'local',
      is_real_time: false,
    };
  }

  // El pull completo precede a cualquier escritura local pendiente: un fallo RLS/red no puede
  // impedir que el usuario reciba el mapa de su evento desde un dispositivo nuevo.
  const remoteSnapshot = await remoteDataSource.fetchSnapshot();
  await repository.applyRemoteSnapshot(remoteSnapshot, syncedAt ?? new Date().toISOString());

  const pendingZones = eventId ? await repository.getPendingZones(eventId) : [];
  const zonesToUpload = identity
    ? pendingZones.filter((zone) => identity.esOrganizador || zone.creado_por === identity.userId)
    : pendingZones;
  await intentarSubida(
    'salas',
    zonesToUpload,
    remoteDataSource.upsertZones?.bind(remoteDataSource),
    async (zone) => {
      await repository.markZoneSynced(zone);
    },
    'El adaptador remoto no admite la sincronización de salas.',
  );

  // Solo se suben filas del evento activo creadas por esta cuenta, salvo el ADMIN organizador.
  const pendingStands = eventId ? await repository.getPendingStands(eventId) : [];
  const standsToUpload = identity
    ? pendingStands.filter((stand) => identity.esOrganizador || stand.creado_por === identity.userId)
    : pendingStands;
  await intentarSubida(
    'stands',
    standsToUpload,
    remoteDataSource.upsertStands?.bind(remoteDataSource),
    async (stand) => {
      await repository.markStandSynced(stand);
    },
  );

  // Los retos después de los stands: `stand_retos.stand_id` los referencia.
  const pendingRetos = eventId && repository.getPendingRetos ? await repository.getPendingRetos(eventId) : [];
  await intentarSubida(
    'retos',
    pendingRetos,
    remoteDataSource.upsertRetos?.bind(remoteDataSource),
    async (reto) => {
      await repository.markRetoSynced?.(reto);
    },
    'El adaptador remoto no admite la sincronización de retos.',
  );

  // Los logros después de stands y salas: `event_achievements` los referencia.
  const pendingLogros =
    eventId && repository.getPendingLogros ? await repository.getPendingLogros(eventId) : [];
  await intentarSubida(
    'logros',
    pendingLogros,
    remoteDataSource.upsertLogros?.bind(remoteDataSource),
    async (logro) => {
      await repository.markLogroSynced?.(logro);
    },
    'El adaptador remoto no admite la sincronización de logros.',
  );

  const pendingTramos =
    eventId && repository.getPendingTramos ? await repository.getPendingTramos(eventId) : [];
  if (pendingTramos.length > 0) {
    try {
      if (!remoteDataSource.upsertTramos) {
        throw new Error('El adaptador remoto no admite la sincronización de tramos de premio.');
      }
      const rechazados = new Set(await remoteDataSource.upsertTramos(pendingTramos));
      for (const tramo of pendingTramos) {
        if (!rechazados.has(tramo.id)) await repository.markTramoSynced?.(tramo);
      }
    } catch (error) {
      console.warn('No se pudieron sincronizar los tramos; se mantienen pendientes.', error);
    }
  }

  return {
    snapshot: await getMapSnapshot(repository, eventId),
    source: 'remote',
    is_real_time: false,
  };
}

async function intentarSubida<T>(
  entidad: string,
  filas: readonly T[],
  subir: ((items: readonly T[]) => Promise<void>) | undefined,
  marcarSincronizada: (fila: T) => Promise<void>,
  errorSinAdaptador?: string,
): Promise<void> {
  if (filas.length === 0) return;
  try {
    if (!subir) {
      throw new Error(errorSinAdaptador ?? `El adaptador remoto no admite la sincronización de ${entidad}.`);
    }
    await subir(filas);
    for (const fila of filas) await marcarSincronizada(fila);
  } catch (error) {
    console.warn(`No se pudieron sincronizar ${entidad}; se mantienen pendientes.`, error);
  }
}
