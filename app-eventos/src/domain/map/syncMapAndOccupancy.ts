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
}

export interface MapSyncUser {
  id: string;
  name: string;
  email: string;
  role: 'ATTENDEE' | 'VIP' | 'STAFF' | 'EXHIBITOR';
  company: string | null;
  linkedin_url: string | null;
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

export async function syncMapAndOccupancy(
  repository: MapSyncRepositoryPort,
  remoteDataSource: MapRemoteDataSource,
  isOnline: boolean,
  syncedAt?: string,
  eventId?: string | null,
): Promise<SyncMapAndOccupancyResult> {
  if (!isOnline) {
    return {
      snapshot: await getMapSnapshot(repository, eventId),
      source: 'local',
      is_real_time: false,
    };
  }

  // Las salas deben existir antes de subir stands que las referencian.
  const pendingZones = eventId ? await repository.getPendingZones(eventId) : [];
  if (pendingZones.length > 0) {
    if (!remoteDataSource.upsertZones) {
      throw new Error('El adaptador remoto no admite la sincronización de salas.');
    }
    await remoteDataSource.upsertZones(pendingZones);
  }

  // Solo se pueden subir filas del evento seleccionado: RLS valida su membresía/organizador.
  const pendingStands = eventId ? await repository.getPendingStands(eventId) : [];
  if (pendingStands.length > 0) {
    await remoteDataSource.upsertStands(pendingStands);
  }

  // Los retos después de los stands: `stand_retos.stand_id` los referencia.
  const pendingRetos = eventId && repository.getPendingRetos ? await repository.getPendingRetos(eventId) : [];
  if (pendingRetos.length > 0) {
    if (!remoteDataSource.upsertRetos) {
      throw new Error('El adaptador remoto no admite la sincronización de retos.');
    }
    await remoteDataSource.upsertRetos(pendingRetos);
  }

  // Los logros después de stands y salas: `event_achievements` los referencia.
  const pendingLogros =
    eventId && repository.getPendingLogros ? await repository.getPendingLogros(eventId) : [];
  if (pendingLogros.length > 0) {
    if (!remoteDataSource.upsertLogros) {
      throw new Error('El adaptador remoto no admite la sincronización de logros.');
    }
    await remoteDataSource.upsertLogros(pendingLogros);
  }

  const pendingTramos =
    eventId && repository.getPendingTramos ? await repository.getPendingTramos(eventId) : [];
  let tramosRechazados = new Set<string>();
  if (pendingTramos.length > 0) {
    if (!remoteDataSource.upsertTramos) {
      throw new Error('El adaptador remoto no admite la sincronización de tramos de premio.');
    }
    tramosRechazados = new Set(await remoteDataSource.upsertTramos(pendingTramos));
  }

  const remoteSnapshot = await remoteDataSource.fetchSnapshot();
  await repository.applyRemoteSnapshot(remoteSnapshot, syncedAt ?? new Date().toISOString());

  // Mantener las filas pendientes durante el pull evita que una lectura remota obsoleta
  // reemplace cambios locales recién subidos. Los marcadores comprueban que no hayan cambiado.
  for (const zone of pendingZones) {
    await repository.markZoneSynced(zone);
  }
  for (const stand of pendingStands) {
    await repository.markStandSynced(stand);
  }
  for (const reto of pendingRetos) {
    await repository.markRetoSynced?.(reto);
  }
  for (const logro of pendingLogros) {
    await repository.markLogroSynced?.(logro);
  }
  for (const tramo of pendingTramos) {
    if (!tramosRechazados.has(tramo.id)) await repository.markTramoSynced?.(tramo);
  }

  return {
    snapshot: await getMapSnapshot(repository, eventId),
    source: 'remote',
    is_real_time: false,
  };
}
