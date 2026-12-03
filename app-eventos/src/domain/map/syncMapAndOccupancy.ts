import { getMapSnapshot, type MapRepositoryPort } from './getMapSnapshot.ts';
import type { AccessLog, MapSnapshot, Stand, Zone } from './mapTypes';

export interface RemoteMapSnapshot {
  stands: Stand[];
  zones: Zone[];
  access_logs: AccessLog[];
  users: MapSyncUser[];
}

export interface MapSyncUser {
  id: string;
  name: string;
  email: string;
  role: 'ATTENDEE' | 'VIP' | 'STAFF' | 'EXHIBITOR';
  company: string | null;
  linkedin_url: string | null;
  created_at: string | null;
}

export interface MapRemoteDataSource {
  fetchSnapshot(): Promise<RemoteMapSnapshot>;
  upsertStands(stands: readonly Stand[]): Promise<void>;
  upsertZones?(zones: readonly Zone[]): Promise<void>;
}

export interface MapSyncRepositoryPort extends MapRepositoryPort {
  getPendingStands(eventId?: string | null): Promise<Stand[]>;
  markStandSynced(stand: Stand): Promise<void>;
  getPendingZones(eventId?: string | null): Promise<Zone[]>;
  markZoneSynced(zone: Zone): Promise<void>;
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

  return {
    snapshot: await getMapSnapshot(repository, eventId),
    source: 'remote',
    is_real_time: false,
  };
}
