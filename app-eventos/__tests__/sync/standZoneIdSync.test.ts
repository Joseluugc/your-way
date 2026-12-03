import { afterEach, describe, expect, it } from '@jest/globals';
import { MapRepository } from '../../src/database/MapRepository';
import { DEMO_EVENTO, DEMO_USERS } from '../../src/database/demoSeedData';
import { createOrUpdateStand } from '../../src/domain/map/manageStand';
import { createOrUpdateZone } from '../../src/domain/map/manageZone';
import {
  syncMapAndOccupancy,
  type MapRemoteDataSource,
  type RemoteMapSnapshot,
} from '../../src/domain/map/syncMapAndOccupancy';
import type { Stand, Zone } from '../../src/domain/map/mapTypes';
import { createAppDatabase } from '../helpers/appDatabase';

const ZONE_ID = '650e8400-e29b-41d4-a716-446655440990';
const STAND_ID = '650e8400-e29b-41d4-a716-446655440991';
const ACTOR = {
  userId: DEMO_USERS[7].id,
  globalRole: 'USER' as const,
  eventId: DEMO_EVENTO.id,
  eventRole: 'STAFF' as const,
  organizerId: null,
  eventFinalizadoAt: null,
  eventDeletedAt: null,
};
const INITIAL_AREA = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 15, y: 20 }];
const MOVED_AREA = [{ x: 35, y: 35 }, { x: 45, y: 35 }, { x: 40, y: 45 }];

describe('sincronización de stands.zone_id', () => {
  let temporaryDatabase: Awaited<ReturnType<typeof createAppDatabase>> | null = null;

  afterEach(() => {
    temporaryDatabase?.cleanup();
    temporaryDatabase = null;
  });

  it('sube la sala antes del stand, envía null al salir y sincroniza el recálculo tras editar el área', async () => {
    temporaryDatabase = await createAppDatabase();
    const repository = new MapRepository(temporaryDatabase.database);
    const uploadedStandBatches: Stand[][] = [];
    const uploadedZoneBatches: Zone[][] = [];
    const uploadOrder: string[] = [];
    let remoteSnapshot: RemoteMapSnapshot = {
      stands: [],
      zones: [],
      access_logs: [],
      users: [],
    };
    const remoteDataSource: MapRemoteDataSource = {
      async upsertZones(zones) {
        uploadOrder.push('zones');
        uploadedZoneBatches.push([...zones]);
      },
      async upsertStands(stands) {
        uploadOrder.push('stands');
        uploadedStandBatches.push([...stands]);
      },
      async fetchSnapshot() {
        return remoteSnapshot;
      },
    };

    const zoneInput = {
      id: ZONE_ID,
      name: 'Sala de prueba',
      max_capacity: 40,
      required_role: 'ATTENDEE' as const,
      evento_id: DEMO_EVENTO.id,
      area: INITIAL_AREA,
    };
    await createOrUpdateZone(ACTOR, zoneInput, repository);
    const createdStand = await createOrUpdateStand(
      'STAFF',
      {
        id: STAND_ID,
        name: 'Estand de prueba',
        map_x: 15,
        map_y: 15,
        evento_id: DEMO_EVENTO.id,
        creado_por: ACTOR.userId,
      },
      repository,
    );

    expect(createdStand.zone_id).toBe(ZONE_ID);
    await syncMapAndOccupancy(repository, remoteDataSource, true, '2026-12-03T10:00:00.000Z', DEMO_EVENTO.id);

    expect(uploadOrder).toEqual(['zones', 'stands']);
    expect(uploadedStandBatches[0][0].zone_id).toBe(ZONE_ID);
    expect(await repository.getPendingStands(DEMO_EVENTO.id)).toEqual([]);

    uploadOrder.length = 0;
    const movedOutside = await createOrUpdateStand(
      'STAFF',
      {
        id: STAND_ID,
        name: 'Estand de prueba',
        map_x: 40,
        map_y: 40,
        evento_id: DEMO_EVENTO.id,
        creado_por: ACTOR.userId,
      },
      repository,
    );
    expect(movedOutside.zone_id).toBeNull();

    remoteSnapshot = {
      stands: [{ ...createdStand, sync_status: 'SYNCED' }],
      zones: [],
      access_logs: [],
      users: [],
    };
    await syncMapAndOccupancy(repository, remoteDataSource, true, '2026-12-03T10:01:00.000Z', DEMO_EVENTO.id);

    expect(uploadOrder).toEqual(['stands']);
    expect(uploadedStandBatches[1][0]).toHaveProperty('zone_id', null);
    expect((await repository.getStands(DEMO_EVENTO.id)).find((stand) => stand.id === STAND_ID)?.zone_id).toBeNull();

    uploadOrder.length = 0;
    await createOrUpdateZone(ACTOR, { ...zoneInput, area: MOVED_AREA }, repository);
    const recalculated = (await repository.getPendingStands(DEMO_EVENTO.id))
      .find((stand) => stand.id === STAND_ID);
    expect(recalculated?.zone_id).toBe(ZONE_ID);
    expect(recalculated?.sync_status).toBe('PENDING');

    remoteSnapshot = {
      stands: [{ ...movedOutside, sync_status: 'SYNCED' }],
      zones: [],
      access_logs: [],
      users: [],
    };
    await syncMapAndOccupancy(repository, remoteDataSource, true, '2026-12-03T10:02:00.000Z', DEMO_EVENTO.id);

    expect(uploadOrder).toEqual(['zones', 'stands']);
    expect(uploadedZoneBatches[1][0].id).toBe(ZONE_ID);
    expect(uploadedStandBatches[2][0].zone_id).toBe(ZONE_ID);
    expect((await repository.getStands(DEMO_EVENTO.id)).find((stand) => stand.id === STAND_ID)?.zone_id).toBe(ZONE_ID);
    expect(await repository.getPendingStands(DEMO_EVENTO.id)).toEqual([]);
  });
});
