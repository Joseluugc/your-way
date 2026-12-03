import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MapRepository } from '../src/database/MapRepository.ts';
import { initializeAppDatabase } from '../src/database/initializeDatabase.ts';
import { createOrUpdateStand } from '../src/domain/map/manageStand.ts';
import { createOrUpdateZone } from '../src/domain/map/manageZone.ts';
import {
  MAP_SEED_EVENT_IDS,
} from '../src/domain/map/mapMockData.ts';
import { syncMapAndOccupancy } from '../src/domain/map/syncMapAndOccupancy.ts';
import {
  canvasPointToMapCoordinates,
  mapCoordinatesToViewportPoint,
} from '../src/domain/map/mapCoordinates.ts';

const STAND_ID = '650e8400-e29b-41d4-a716-999999999991';
const STAFF_ACTOR = {
  userId: 'd1000000-0000-4000-8000-000000000001',
  globalRole: 'USER',
  eventId: MAP_SEED_EVENT_IDS[0],
  eventRole: 'STAFF',
  organizerId: null,
  eventFinalizadoAt: null,
  eventDeletedAt: null,
};
const VALID_AREA = [
  { x: 10, y: 10 },
  { x: 40, y: 10 },
  { x: 25, y: 40 },
];

function openDatabase(path) {
  const sqlite = new DatabaseSync(path);
  return {
    sqlite,
    database: {
      execAsync: async (sql) => sqlite.exec(sql),
      getFirstAsync: async (sql, ...parameters) =>
        sqlite.prepare(sql).get(...parameters) ?? null,
      getAllAsync: async (sql, ...parameters) => sqlite.prepare(sql).all(...parameters),
      runAsync: async (sql, ...parameters) => sqlite.prepare(sql).run(...parameters),
      withTransactionAsync: async (operation) => {
        sqlite.exec('BEGIN');
        try {
          await operation();
          sqlite.exec('COMMIT');
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      },
    },
  };
}

async function createInitializedDatabase() {
  const directory = mkdtempSync(join(tmpdir(), 'your-way-stand-'));
  const path = join(directory, 'map.sqlite');
  const opened = openDatabase(path);
  const wasDev = globalThis.__DEV__;
  globalThis.__DEV__ = false;
  try {
    await initializeAppDatabase(opened.database);
  } finally {
    globalThis.__DEV__ = wasDev;
  }
  return { ...opened, path, directory };
}

function cleanup(opened) {
  opened.sqlite.close();
  rmSync(opened.path, { force: true });
  rmdirSync(opened.directory);
}

const validInput = {
  id: STAND_ID,
  name: 'Estand de prueba',
  owner_id: null,
  map_x: 42.5,
  map_y: 61,
  evento_id: MAP_SEED_EVENT_IDS[0],
};

test('rejects stand create and update unless the active role is STAFF', async () => {
  let saved = false;
  const repository = {
    getZones: async () => [],
    saveStand: async () => { saved = true; },
  };

  await assert.rejects(
    createOrUpdateStand('ATTENDEE', validInput, repository),
    /se requiere el rol STAFF/i,
  );
  await assert.rejects(
    createOrUpdateStand('VIP', validInput, repository),
    /se requiere el rol STAFF/i,
  );
  assert.equal(saved, false);
});

test('validates stand names, positions, event IDs, and optional owner IDs', async () => {
  const repository = { getZones: async () => [], saveStand: async () => {} };

  await assert.rejects(
    createOrUpdateStand('STAFF', { ...validInput, name: '  ' }, repository),
    /nombre para el estand/i,
  );
  for (const [map_x, map_y] of [[-1, 25], [25, 101], [Number.NaN, 25]]) {
    await assert.rejects(
      createOrUpdateStand('STAFF', { ...validInput, map_x, map_y }, repository),
      /posición válida/i,
    );
  }
  await assert.rejects(
    createOrUpdateStand('STAFF', { ...validInput, owner_id: 'not-a-uuid' }, repository),
    /propietario no es válido/i,
  );
});

test('asigna stands al área que los contiene y recalcula sus salas al editar la geometría', async () => {
  const opened = await createInitializedDatabase();
  try {
    const repository = new MapRepository(opened.database);
    const firstArea = [
      { x: 10, y: 10 },
      { x: 40, y: 10 },
      { x: 25, y: 40 },
    ];
    const secondArea = [
      { x: 50, y: 50 },
      { x: 90, y: 50 },
      { x: 70, y: 90 },
    ];
    const zoneInput = {
      id: '650e8400-e29b-41d4-a716-999999999995',
      name: 'Sala de asignación',
      max_capacity: 40,
      required_role: 'ATTENDEE',
      evento_id: MAP_SEED_EVENT_IDS[0],
      area: firstArea,
    };
    const actor = {
      ...STAFF_ACTOR,
      userId: 'd1000000-0000-4000-8000-000000000001',
    };
    await createOrUpdateZone(actor, zoneInput, repository);

    const firstStandId = '650e8400-e29b-41d4-a716-999999999996';
    const secondStandId = '650e8400-e29b-41d4-a716-999999999997';
    const firstStand = await createOrUpdateStand('STAFF', {
      ...validInput,
      id: firstStandId,
      name: 'En primera sala',
      map_x: 25,
      map_y: 20,
      creado_por: actor.userId,
    }, repository);
    const secondStand = await createOrUpdateStand('STAFF', {
      ...validInput,
      id: secondStandId,
      name: 'Fuera de sala',
      map_x: 70,
      map_y: 70,
      creado_por: actor.userId,
    }, repository);

    assert.equal(firstStand.zone_id, zoneInput.id);
    assert.equal(secondStand.zone_id, null);
    assert.equal(firstStand.sync_status, 'PENDING');

    await createOrUpdateZone(actor, { ...zoneInput, area: secondArea }, repository);
    const assigned = await repository.getStands(MAP_SEED_EVENT_IDS[0]);
    const firstAfterMove = assigned.find((stand) => stand.id === firstStandId);
    const secondAfterMove = assigned.find((stand) => stand.id === secondStandId);
    assert.equal(firstAfterMove.zone_id, null);
    assert.equal(secondAfterMove.zone_id, zoneInput.id);
    assert.equal(firstAfterMove.sync_status, 'PENDING');
    assert.equal(secondAfterMove.sync_status, 'PENDING');

    const movedStand = await createOrUpdateStand('STAFF', {
      ...validInput,
      id: firstStandId,
      name: 'En segunda sala',
      map_x: 70,
      map_y: 70,
      creado_por: actor.userId,
    }, repository);
    assert.equal(movedStand.zone_id, zoneInput.id);
    assert.equal(movedStand.sync_status, 'PENDING');

    await repository.markZoneDeleted(zoneInput.id, '2026-12-03T10:00:00.000Z');
    const afterDelete = await repository.getStands(MAP_SEED_EVENT_IDS[0]);
    assert.equal(afterDelete.find((stand) => stand.id === secondStandId).zone_id, null);
    assert.equal(afterDelete.some((stand) => stand.id === secondStandId), true);
    assert.equal(afterDelete.find((stand) => stand.id === secondStandId).sync_status, 'PENDING');
  } finally {
    cleanup(opened);
  }
});

test('revierte la forma de una sala si falla el recálculo de sus stands', async () => {
  const opened = await createInitializedDatabase();
  try {
    const repository = new MapRepository(opened.database);
    const zoneId = '650e8400-e29b-41d4-a716-999999999998';
    const standId = '650e8400-e29b-41d4-a716-999999999999';
    const firstArea = [
      { x: 10, y: 10 },
      { x: 40, y: 10 },
      { x: 25, y: 40 },
    ];
    const actor = { ...STAFF_ACTOR, userId: 'd1000000-0000-4000-8000-000000000001' };
    const zone = {
      id: zoneId,
      name: 'Sala transaccional',
      max_capacity: 40,
      required_role: 'ATTENDEE',
      evento_id: MAP_SEED_EVENT_IDS[0],
      area: firstArea,
    };
    await createOrUpdateZone(actor, zone, repository);
    await createOrUpdateStand('STAFF', {
      ...validInput,
      id: standId,
      map_x: 25,
      map_y: 20,
      creado_por: actor.userId,
    }, repository);
    opened.sqlite.exec(`
      CREATE TRIGGER fail_stand_reassignment
      BEFORE UPDATE OF zone_id ON stands
      WHEN OLD.id = '${standId}'
      BEGIN
        SELECT RAISE(ABORT, 'forced assignment failure');
      END;
    `);

    await assert.rejects(
      createOrUpdateZone(actor, {
        ...zone,
        area: [
          { x: 60, y: 60 },
          { x: 90, y: 60 },
          { x: 75, y: 90 },
        ],
      }, repository),
      /forced assignment failure/,
    );
    const [savedZone] = opened.sqlite
      .prepare('SELECT area_json FROM zones WHERE id = ?')
      .all(zoneId);
    const [savedStand] = opened.sqlite
      .prepare('SELECT zone_id FROM stands WHERE id = ?')
      .all(standId);
    assert.deepEqual(JSON.parse(savedZone.area_json), firstArea);
    assert.equal(savedStand.zone_id, zoneId);
  } finally {
    cleanup(opened);
  }
});

test('allows zone management only to active STAFF or the ADMIN organizer', async () => {
  const validZone = {
    id: '650e8400-e29b-41d4-a716-999999999994',
    name: 'Sala principal',
    max_capacity: 120,
    required_role: 'ATTENDEE',
    evento_id: MAP_SEED_EVENT_IDS[0],
    area: VALID_AREA,
  };
  let saved = false;
  const repository = {
    getZones: async () => [],
    saveZone: async () => { saved = true; },
  };

  await assert.rejects(
    createOrUpdateZone({ ...STAFF_ACTOR, eventRole: 'ATTENDEE' }, validZone, repository),
    /STAFF del evento o su ADMIN organizador/i,
  );
  await assert.rejects(
    createOrUpdateZone({ ...STAFF_ACTOR, eventId: MAP_SEED_EVENT_IDS[1] }, validZone, repository),
    /STAFF del evento o su ADMIN organizador/i,
  );
  await assert.rejects(
    createOrUpdateZone({
      ...STAFF_ACTOR,
      globalRole: 'ADMIN',
      eventId: MAP_SEED_EVENT_IDS[0],
      eventRole: null,
      userId: 'd1000000-0000-4000-8000-000000000011',
      organizerId: 'd1000000-0000-4000-8000-000000000012',
    }, validZone, repository),
    /STAFF del evento o su ADMIN organizador/i,
  );
  await assert.rejects(
    createOrUpdateZone({ ...STAFF_ACTOR, eventFinalizadoAt: '2026-11-30T10:00:00Z' }, validZone, repository),
    /STAFF del evento o su ADMIN organizador/i,
  );
  await assert.rejects(
    createOrUpdateZone({ ...STAFF_ACTOR, eventDeletedAt: '2026-11-30T10:00:00Z' }, validZone, repository),
    /STAFF del evento o su ADMIN organizador/i,
  );
  const organizerId = 'd1000000-0000-4000-8000-000000000011';
  const administered = await createOrUpdateZone({
    userId: organizerId,
    globalRole: 'ADMIN',
    eventId: MAP_SEED_EVENT_IDS[0],
    eventRole: null,
    organizerId,
    eventFinalizadoAt: null,
    eventDeletedAt: null,
  }, validZone, repository);
  assert.equal(administered.sync_status, 'PENDING');
  assert.equal(saved, true);
});

test('validates zone name, positive integer capacity, and normalized polygon', async () => {
  const validZone = {
    id: '650e8400-e29b-41d4-a716-999999999994',
    name: 'Sala principal',
    max_capacity: 120,
    required_role: 'ATTENDEE',
    evento_id: MAP_SEED_EVENT_IDS[0],
    area: VALID_AREA,
  };
  let saved = false;
  const repository = {
    getZones: async () => [],
    saveZone: async () => { saved = true; },
  };

  await assert.rejects(
    createOrUpdateZone(STAFF_ACTOR, { ...validZone, name: '  ' }, repository),
    /nombre para la sala/i,
  );
  for (const capacity of [0, -1, 1.5, Number.NaN]) {
    await assert.rejects(
      createOrUpdateZone(STAFF_ACTOR, { ...validZone, max_capacity: capacity }, repository),
      /aforo máximo/i,
    );
  }
  for (const area of [
    [{ x: 1, y: 1 }, { x: 2, y: 2 }],
    [...VALID_AREA, ...VALID_AREA, ...VALID_AREA, ...VALID_AREA, ...VALID_AREA, ...VALID_AREA, ...VALID_AREA],
    [{ x: -1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }],
    [{ x: 10, y: 10 }, { x: 40, y: 40 }, { x: 10, y: 40 }, { x: 40, y: 10 }],
    [{ x: 10, y: 10 }, { x: 20, y: 20 }, { x: 30, y: 30 }],
  ]) {
    await assert.rejects(
      createOrUpdateZone(STAFF_ACTOR, { ...validZone, area }, repository),
      /sala/i,
    );
  }
  assert.equal(saved, false);
});

test('rejects a zone overlapping another active polygon and ignores deleted zones', async () => {
  const validZone = {
    id: '650e8400-e29b-41d4-a716-999999999994',
    name: 'Nueva sala',
    max_capacity: 120,
    required_role: 'ATTENDEE',
    evento_id: MAP_SEED_EVENT_IDS[0],
    area: [{ x: 20, y: 20 }, { x: 50, y: 20 }, { x: 35, y: 50 }],
  };
  const otherZone = {
    id: '650e8400-e29b-41d4-a716-999999999993',
    name: 'Sala existente',
    max_capacity: 100,
    current_capacity: 0,
    required_role: 'ATTENDEE',
    evento_id: MAP_SEED_EVENT_IDS[0],
    area: [{ x: 30, y: 30 }, { x: 60, y: 30 }, { x: 45, y: 60 }],
  };
  const repository = { getZones: async () => [otherZone], saveZone: async () => {} };

  await assert.rejects(
    createOrUpdateZone(STAFF_ACTOR, validZone, repository),
    /se solapa con «Sala existente»/i,
  );
  await createOrUpdateZone(
    STAFF_ACTOR,
    validZone,
    { ...repository, getZones: async () => [{ ...otherZone, deleted_at: '2026-01-01T00:00:00Z' }] },
  );
});

test('persists a zone pending and isolates it by event', async () => {
  const opened = await createInitializedDatabase();
  try {
    const repository = new MapRepository(opened.database);
    const zoneId = '650e8400-e29b-41d4-a716-999999999995';
    const zone = await createOrUpdateZone(
      { ...STAFF_ACTOR, eventId: MAP_SEED_EVENT_IDS[1] },
      {
        id: zoneId,
        name: 'Sala offline',
        max_capacity: 80,
        required_role: 'VIP',
        evento_id: MAP_SEED_EVENT_IDS[1],
        area: [{ x: 30, y: 30 }, { x: 50, y: 30 }, { x: 40, y: 50 }],
      },
      repository,
    );
    assert.equal(zone.sync_status, 'PENDING');
    assert.deepEqual(zone.area, [{ x: 30, y: 30 }, { x: 50, y: 30 }, { x: 40, y: 50 }]);
    assert.equal((await repository.getZones(MAP_SEED_EVENT_IDS[1])).some((item) => item.id === zoneId), true);
    assert.equal((await repository.getZones(MAP_SEED_EVENT_IDS[0])).some((item) => item.id === zoneId), false);

    const uploaded = [];
    await syncMapAndOccupancy(
      repository,
      {
        upsertZones: async (zones) => { uploaded.push(...zones); },
        upsertStands: async () => {},
        fetchSnapshot: async () => ({ stands: [], zones: [], access_logs: [], users: [] }),
      },
      true,
      '2026-11-20T12:00:00.000Z',
      MAP_SEED_EVENT_IDS[1],
    );
    assert.equal(uploaded.length, 1);
    assert.equal(uploaded[0].id, zoneId);
    assert.deepEqual(uploaded[0].area, zone.area);
    assert.equal(uploaded[0].sync_status, 'PENDING');
  } finally {
    cleanup(opened);
  }
});

test('maps normalized coordinates reversibly through zoom and pan', () => {
  const coordinates = { map_x: 15.5, map_y: 68.25 };
  const viewport = { width: 380, height: 310 };

  for (const [zoom, pan] of [
    [1, { x: 0, y: 0 }],
    [2.25, { x: -180, y: 125 }],
    [0.75, { x: 220, y: -90 }],
  ]) {
    const point = mapCoordinatesToViewportPoint(coordinates, pan, zoom, viewport, 800);
    const recovered = canvasPointToMapCoordinates(point, pan, zoom, viewport, 800);
    assert.ok(Math.abs(recovered.map_x - coordinates.map_x) < 1e-9);
    assert.ok(Math.abs(recovered.map_y - coordinates.map_y) < 1e-9);
  }
});

test('persists pending stands offline, isolates them by event, and uploads each UUID once', async () => {
  const firstOpen = await createInitializedDatabase();
  let reopened = null;
  let current = firstOpen;
  try {
    const repository = new MapRepository(firstOpen.database);
    const created = await createOrUpdateStand(
      'STAFF',
      { ...validInput, id: undefined },
      repository,
      () => STAND_ID,
    );
    const standFromOtherEvent = {
      ...validInput,
      id: '650e8400-e29b-41d4-a716-446655440991',
      name: 'Estand de otro evento',
      evento_id: MAP_SEED_EVENT_IDS[1],
      zone_id: null,
    };
    await repository.saveStand(standFromOtherEvent);
    assert.equal(created.sync_status, 'PENDING');
    assert.equal((await repository.getStands(MAP_SEED_EVENT_IDS[0])).some((item) => item.id === STAND_ID), true);
    assert.equal((await repository.getStands(MAP_SEED_EVENT_IDS[1])).some((item) => item.id === STAND_ID), false);
    assert.equal((await repository.getPendingStands()).length, 2);

    firstOpen.sqlite.close();
    reopened = openDatabase(firstOpen.path);
    current = reopened;
    const reopenedRepository = new MapRepository(reopened.database);
    const persisted = (await reopenedRepository.getPendingStands()).find((item) => item.id === STAND_ID);
    assert.ok(persisted);
    assert.equal(persisted.evento_id, MAP_SEED_EVENT_IDS[0]);

    const uploaded = [];
    const remoteDataSource = {
      upsertStands: async (stands) => { uploaded.push(...stands); },
      fetchSnapshot: async () => ({ stands: [], zones: [], access_logs: [], users: [] }),
    };
    const syncedAt = '2026-11-20T10:05:00.000Z';

    await syncMapAndOccupancy(
      reopenedRepository,
      remoteDataSource,
      true,
      syncedAt,
      MAP_SEED_EVENT_IDS[0],
    );
    await syncMapAndOccupancy(
      reopenedRepository,
      remoteDataSource,
      true,
      syncedAt,
      MAP_SEED_EVENT_IDS[0],
    );

    assert.equal(uploaded.length, 1);
    assert.equal(uploaded[0].id, STAND_ID);
    assert.equal(uploaded[0].evento_id, MAP_SEED_EVENT_IDS[0]);
    assert.equal((await reopenedRepository.getPendingStands()).length, 1);
    assert.equal(
      (await reopenedRepository.getPendingStands(MAP_SEED_EVENT_IDS[1])).some(
        (item) => item.id === standFromOtherEvent.id,
      ),
      true,
    );
    assert.equal(
      (await reopenedRepository.getStands(MAP_SEED_EVENT_IDS[0])).some((item) => item.id === STAND_ID),
      true,
    );
    assert.equal(await reopenedRepository.getLastSyncedAt(), syncedAt);
  } finally {
    current.sqlite.close();
    rmSync(firstOpen.path, { force: true });
    rmdirSync(firstOpen.directory);
  }
});

test('migration adds event and sync columns without discarding existing stands', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'your-way-stand-migration-'));
  const path = join(directory, 'map.sqlite');
  const opened = { ...openDatabase(path), path, directory };
  const existingEventId = '650e8400-e29b-41d4-a716-999999999992';
  const existingStandId = '650e8400-e29b-41d4-a716-999999999993';

  try {
    opened.sqlite.exec(`
      CREATE TABLE stands (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        owner_id TEXT,
        map_x REAL NOT NULL,
        map_y REAL NOT NULL
      );
      INSERT INTO stands VALUES ('${existingStandId}', 'Stand anterior', NULL, 21.5, 37.25);
      CREATE TABLE eventos (
        id TEXT PRIMARY KEY NOT NULL,
        titulo TEXT NOT NULL,
        fecha_inicio TEXT NOT NULL,
        fecha_fin TEXT NOT NULL,
        ubicacion TEXT NOT NULL,
        descripcion TEXT,
        updated_at TEXT,
        deleted_at TEXT,
        sync_status TEXT NOT NULL DEFAULT 'pending'
      );
      INSERT INTO eventos (
        id, titulo, fecha_inicio, fecha_fin, ubicacion, descripcion, updated_at, sync_status
      ) VALUES (
        '${existingEventId}', 'Evento existente', '2020-01-01T10:00:00Z',
        '2020-01-01T11:00:00Z', 'Sala', NULL, '2020-01-01T00:00:00Z', 'synced'
      );
      -- Caché de avisos tal y como la deja la migración 2.
      CREATE TABLE cached_notifications (
        id TEXT PRIMARY KEY NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        related_zone_id TEXT,
        received_at TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0
      );
      PRAGMA user_version = 2;
    `);

    const wasDev = globalThis.__DEV__;
    globalThis.__DEV__ = false;
    try {
      await initializeAppDatabase(opened.database);
    } finally {
      globalThis.__DEV__ = wasDev;
    }

    const repository = new MapRepository(opened.database);
    const migrated = await repository.getStands(existingEventId);
    assert.equal(migrated.length, 1);
    assert.equal(migrated[0].id, existingStandId);
    assert.equal(migrated[0].map_x, 21.5);
    assert.equal(migrated[0].map_y, 37.25);
    assert.equal(migrated[0].sync_status, 'SYNCED');
  } finally {
    cleanup(opened);
  }
});
