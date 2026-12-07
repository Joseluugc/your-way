import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { DEMO_EVENTO } from '../../src/database/demoSeedData';
import { MapRepository } from '../../src/database/MapRepository';
import { getEventos, insertEvent, type NuevoEvento } from '../../src/database/eventQueries';
import { prepararSincronizacionDelUsuario, CLAVE_ULTIMO_USUARIO } from '../../src/database/syncOwner';
import { eventosDelPerfil } from '../../src/domain/eventos/eventoActivo';
import { MAP_SEED_EVENT_IDS } from '../../src/domain/map/mapMockData';
import { syncMapAndOccupancy } from '../../src/domain/map/syncMapAndOccupancy';
import { syncEventos } from '../../src/sync/eventosSync';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import type { RemoteMapSnapshot } from '../../src/domain/map/syncMapAndOccupancy';
import { mockEventosRemote } from '../helpers/fakeSupabase';
import { createAppDatabase } from '../helpers/appDatabase';

jest.mock('../../src/lib/supabase', () => require('../helpers/fakeSupabase').fakeSupabaseModule);
jest.mock('../../src/lib/bytesAleatorios', () => ({
  bytesAleatorios: (cantidad: number) => require('node:crypto').randomBytes(cantidad),
}));

const ADMIN_A = 'd1000000-0000-4000-8000-000000000091';
const ADMIN_B = 'd1000000-0000-4000-8000-000000000092';
const EVENT_A = 'e0000000-0000-4000-8000-000000000091';
const EVENT_B = 'e0000000-0000-4000-8000-000000000092';
const MAP_EVENT = 'e0000000-0000-4000-8000-000000000093';
const MAP_ZONE = 'd2000000-0000-4000-8000-000000000091';
const MAP_STAND = 'd3000000-0000-4000-8000-000000000091';
const NOW = '2026-12-07T10:00:00.000Z';

function evento(id: string, organizadorId: string): NuevoEvento {
  return {
    id,
    titulo: `Evento ${id}`,
    fecha_inicio: NOW,
    fecha_fin: '2026-12-07T11:00:00.000Z',
    ubicacion: 'Recinto',
    descripcion: null,
    codigo: `COD${id.slice(-3)}`,
    codigo_staff: `STF${id.slice(-3)}`,
    organizador_id: organizadorId,
    aforo_global: 100,
  };
}

function remoteEvento(id: string, organizadorId: string) {
  return {
    ...evento(id, organizadorId),
    mapa_path: null,
    abierto_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    finalizado_at: null,
  };
}

describe('sincronización de arranque y aislamiento de cuenta', () => {
  let temporaryDatabase: Awaited<ReturnType<typeof createAppDatabase>> | null = null;

  afterEach(() => {
    temporaryDatabase?.cleanup();
    temporaryDatabase = null;
    mockEventosRemote.reset();
  });

  it('no sube semillas demo y descarga eventos reales aunque un push propio reciba 42501', async () => {
    temporaryDatabase = await createAppDatabase();
    mockEventosRemote.authUserId = ADMIN_B;
    mockEventosRemote.isAdmin = true;
    mockEventosRemote.writeFromOtherDevice(remoteEvento(EVENT_B, ADMIN_B));

    const pending = evento(EVENT_A, ADMIN_B);
    await insertEvent(temporaryDatabase.database, pending);
    mockEventosRemote.rejectNextUpsertWith('42501', 'new row violates row-level security policy');

    await expect(syncEventos(temporaryDatabase.database)).resolves.toEqual({
      conflictoEventoActivo: false,
    });

    const pendingSeeds = await temporaryDatabase.database.getAllAsync<{ id: string }>(
      `SELECT id FROM eventos
       WHERE id IN (?, ?) AND sync_status = 'pending'`,
      MAP_SEED_EVENT_IDS[0],
      MAP_SEED_EVENT_IDS[1],
    );
    expect(pendingSeeds).toEqual([]);
    expect(mockEventosRemote.upserts).toEqual([]);
    expect(await temporaryDatabase.database.getFirstAsync(
      'SELECT id FROM eventos WHERE id = ? AND sync_status = ?',
      EVENT_B,
      'synced',
    )).toMatchObject({ id: EVENT_B });
    expect(await temporaryDatabase.database.getFirstAsync(
      'SELECT id FROM eventos WHERE id = ? AND sync_status = ?',
      EVENT_A,
      'pending',
    )).toMatchObject({ id: EVENT_A });
  });

  it('aplica el pull de salas y stands aunque falle por RLS la subida local', async () => {
    temporaryDatabase = await createAppDatabase();
    const repository = new MapRepository(temporaryDatabase.database);
    const localStand = {
      id: MAP_STAND,
      name: 'Pendiente local',
      owner_id: null,
      map_x: 20,
      map_y: 30,
      evento_id: DEMO_EVENTO.id,
      zone_id: null,
      creado_por: ADMIN_A,
      deleted_at: null,
      sync_status: 'PENDING' as const,
    };
    await repository.saveStand(localStand);

    const remoteSnapshot: RemoteMapSnapshot = {
      stands: [{
        ...localStand,
        id: 'd3000000-0000-4000-8000-000000000092',
        name: 'Estand remoto',
        zone_id: MAP_ZONE,
        sync_status: 'SYNCED',
      }],
      zones: [{
        id: MAP_ZONE,
        name: 'Sala remota',
        max_capacity: 40,
        current_capacity: 3,
        required_role: 'ATTENDEE',
        evento_id: DEMO_EVENTO.id,
        map_x: 50,
        map_y: 50,
        area: [{ x: 40, y: 40 }, { x: 60, y: 40 }, { x: 50, y: 60 }],
        creado_por: null,
        deleted_at: null,
        sync_status: 'SYNCED',
      }],
      access_logs: [],
      users: [],
    };
    let attemptedStandPush = false;

    const result = await syncMapAndOccupancy(
      repository,
      {
        async fetchSnapshot() {
          return remoteSnapshot;
        },
        async upsertStands() {
          attemptedStandPush = true;
          const error = Object.assign(new Error('RLS denied'), { code: '42501' });
          throw error;
        },
        async upsertZones() {},
      },
      true,
      NOW,
      DEMO_EVENTO.id,
      { userId: ADMIN_B, esOrganizador: false },
    );

    expect(result.snapshot.stands.map((stand) => stand.name)).toContain('Estand remoto');
    expect(result.snapshot.zones.map(({ zone }) => zone.id)).toContain(MAP_ZONE);
    expect((await repository.getPendingStands(DEMO_EVENTO.id)).map(({ id }) => id)).toContain(MAP_STAND);
    expect(attemptedStandPush).toBe(false);
  });

  it('al cambiar de cuenta reinicia cursores, no sube eventos ajenos y filtra la vista al evento activo', async () => {
    temporaryDatabase = await createAppDatabase();
    const storage = new Map<string, string>([[CLAVE_ULTIMO_USUARIO, ADMIN_A]]);
    const keyStore = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    };
    await insertEvent(temporaryDatabase.database, evento(EVENT_A, ADMIN_A));
    await prepararSincronizacionDelUsuario(temporaryDatabase.database, ADMIN_B, keyStore);

    mockEventosRemote.authUserId = ADMIN_B;
    mockEventosRemote.isAdmin = false;
    mockEventosRemote.writeFromOtherDevice(remoteEvento(EVENT_B, ADMIN_A));
    await syncEventos(temporaryDatabase.database);

    const perfilB: PerfilActivo = {
      id: ADMIN_B,
      nombre: 'Cuenta B',
      email: 'b@example.com',
      rol: 'USER',
      evento: { id: EVENT_B, titulo: 'Evento B', rol: 'ATTENDEE' },
    };
    const visibles = eventosDelPerfil(await getEventos(temporaryDatabase.database), perfilB);

    expect(storage.get(CLAVE_ULTIMO_USUARIO)).toBe(ADMIN_B);
    expect(visibles.map(({ id }) => id)).toEqual([EVENT_B]);
    expect(mockEventosRemote.upserts).toEqual([]);
    expect(await temporaryDatabase.database.getFirstAsync(
      'SELECT id FROM eventos WHERE id = ? AND sync_status = ?',
      EVENT_A,
      'pending',
    )).toMatchObject({ id: EVENT_A });
  });
});
