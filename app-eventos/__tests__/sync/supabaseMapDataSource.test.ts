import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { SupabaseMapDataSource } from '../../src/sync/supabaseMapDataSource';
import { DEMO_STANDS, DEMO_USERS, DEMO_ZONES } from '../../src/database/demoSeedData';
import type { Stand, Zone } from '../../src/domain/map/mapTypes';

/**
 * Doble del cliente de Supabase para las tablas del plano: devuelve las filas configuradas
 * por tabla (respetando `range` e `in`) y registra las subidas.
 */
type Row = Record<string, unknown>;
const mockTables: Record<string, Row[]> = {};
const mockUpserts: { table: string; rows: Row[] }[] = [];
let mockUpsertError: { message: string } | null = null;

jest.mock('../../src/lib/supabase', () => {
  class Query {
    private from = 0;
    private to = Number.POSITIVE_INFINITY;
    private filtro: { columna: string; valores: string[] } | null = null;
    private readonly table: string;
    constructor(tableName: string) {
      this.table = tableName;
    }
    select() {
      return this;
    }
    range(from: number, to: number) {
      this.from = from;
      this.to = to;
      return this;
    }
    in(columna: string, valores: string[]) {
      this.filtro = { columna, valores };
      return this;
    }
    is() {
      return this;
    }
    upsert(rows: Row[]) {
      mockUpserts.push({ table: this.table, rows });
      return Promise.resolve({ error: mockUpsertError });
    }
    then(resolve: (value: { data: Row[]; error: null }) => unknown) {
      let rows = mockTables[this.table] ?? [];
      const filtro = this.filtro;
      if (filtro) rows = rows.filter((row) => filtro.valores.includes(row[filtro.columna] as string));
      return Promise.resolve({ data: rows.slice(this.from, this.to + 1), error: null }).then(resolve);
    }
  }
  return {
    ensureSession: async () => true,
    supabase: { from: (table: string) => new Query(table) },
  };
});

const remoteStand = (index: number) => {
  const { id, name, owner_id, map_x, map_y, evento_id, zone_id } = DEMO_STANDS[index];
  return { id, name, owner_id, map_x, map_y, evento_id, zone_id };
};
const remoteZone = (index: number) => ({
  ...DEMO_ZONES[index],
  current_capacity: 0,
  area_json: null,
  creado_por: null,
  deleted_at: null,
});
const localZone = (index: number) => ({
  ...DEMO_ZONES[index],
  current_capacity: 0,
  area: null,
  creado_por: null,
  deleted_at: null,
  sync_status: 'SYNCED',
});
// Spec 09b: en Supabase `users.role` es el rol global; el rol en el evento va en evento_miembros.
const remoteUser = (index: number) => {
  const { id, name, email, company } = DEMO_USERS[index];
  return { id, name, email, company, role: 'USER', linkedin_url: null, created_at: '2026-11-15T09:00:00.000Z' };
};
const remoteMember = (index: number) => ({ user_id: DEMO_USERS[index].id, rol: DEMO_USERS[index].role });
const ACCESS_LOG = {
  id: 'a0000000-0000-4000-8000-000000000001',
  user_id: DEMO_USERS[0].id,
  zone_id: DEMO_ZONES[0].id,
  action: 'ENTRY',
  timestamp: '2026-11-15T10:00:00.000Z',
};

describe('[US-03.4] adaptador remoto del plano (SupabaseMapDataSource)', () => {
  const source = new SupabaseMapDataSource();

  beforeEach(() => {
    for (const key of Object.keys(mockTables)) delete mockTables[key];
    mockUpserts.length = 0;
    mockUpsertError = null;
    mockTables.stands = [remoteStand(0), remoteStand(2)];
    mockTables.zones = [remoteZone(0), remoteZone(1)];
    mockTables.access_logs = [ACCESS_LOG];
    mockTables.users = DEMO_USERS.map((_, index) => remoteUser(index));
    mockTables.evento_miembros = DEMO_USERS.map((_, index) => remoteMember(index));
  });

  it('[US-03.4] descarga estands, zonas y accesos y los marca como sincronizados', async () => {
    const snapshot = await source.fetchSnapshot();

    expect(snapshot.stands.map((stand) => stand.id)).toEqual([DEMO_STANDS[0].id, DEMO_STANDS[2].id]);
    expect(snapshot.stands.every((stand) => stand.sync_status === 'SYNCED')).toBe(true);
    expect(snapshot.zones).toEqual([localZone(0), localZone(1)]);
    expect(snapshot.access_logs).toEqual([ACCESS_LOG]);
  });

  it('[US-03.4] solo descarga los usuarios que aparecen como dueños o en los accesos', async () => {
    const snapshot = await source.fetchSnapshot();

    // Dueño del estand 0 (expositor) y usuario del registro de acceso.
    expect(snapshot.users.map((user) => user.id).sort()).toEqual(
      [DEMO_STANDS[0].owner_id, ACCESS_LOG.user_id].sort(),
    );
  });

  it('[US-09b.2] el rol local de cada usuario es su rol en el evento, no el rol global', async () => {
    const carlos = DEMO_USERS.findIndex((user) => user.id === DEMO_STANDS[0].owner_id);
    const snapshot = await source.fetchSnapshot();

    const roles = Object.fromEntries(snapshot.users.map((user) => [user.id, user.role]));
    expect(roles).toEqual({
      [DEMO_USERS[carlos].id]: 'EXHIBITOR',
      [ACCESS_LOG.user_id]: 'ATTENDEE',
    });
  });

  it('[US-09b.2] un usuario que no es miembro de un evento visible se guarda como ATTENDEE', async () => {
    const carlos = DEMO_USERS.findIndex((user) => user.id === DEMO_STANDS[0].owner_id);
    mockTables.evento_miembros = [];

    const snapshot = await source.fetchSnapshot();

    expect(snapshot.users.find((user) => user.id === DEMO_USERS[carlos].id)?.role).toBe('ATTENDEE');
  });

  it('[US-09b.2] rechaza un miembro de evento con un rol desconocido', async () => {
    mockTables.evento_miembros = [{ user_id: DEMO_USERS[0].id, rol: 'ADMIN' }];

    await expect(source.fetchSnapshot()).rejects.toThrow('miembro de evento con datos inválidos');
  });

  it('[US-03.4] lee todas las páginas de una tabla grande', async () => {
    mockTables.access_logs = Array.from({ length: 1201 }, (_, index) => ({
      ...ACCESS_LOG,
      id: `a0000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    }));

    const snapshot = await source.fetchSnapshot();

    expect(snapshot.access_logs).toHaveLength(1201);
  });

  it.each([
    ['un estand sin UUID válido', 'stands', { ...remoteStand(0), id: 'estand-1' }, 'estand con datos inválidos'],
    ['un estand sin evento', 'stands', { ...remoteStand(0), evento_id: null }, 'estand con datos inválidos'],
    ['una zona con aforo no entero', 'zones', { ...remoteZone(0), max_capacity: 10.5 }, 'zona con datos inválidos'],
    ['una zona con un rol desconocido', 'zones', { ...remoteZone(0), required_role: 'ADMIN' }, 'zona con datos inválidos'],
    ['un acceso con acción desconocida', 'access_logs', { ...ACCESS_LOG, action: 'JUMP' }, 'registro de acceso con datos inválidos'],
    ['un acceso con fecha inválida', 'access_logs', { ...ACCESS_LOG, timestamp: 'ayer' }, 'registro de acceso con datos inválidos'],
  ])('[US-03.4] rechaza %s sin tocar los datos locales', async (_case, table, row, message) => {
    mockTables[table] = [row];

    await expect(source.fetchSnapshot()).rejects.toThrow(message);
  });

  it('[US-03.4] rechaza un usuario relacionado con datos inválidos', async () => {
    // Carlos, dueño de los estands: un usuario relacionado con el snapshot.
    const carlos = DEMO_USERS.findIndex((user) => user.id === DEMO_STANDS[0].owner_id);
    mockTables.users = [{ ...remoteUser(carlos), name: null }];

    await expect(source.fetchSnapshot()).rejects.toThrow('usuario relacionado con datos inválidos');
  });

  it('[US-03.4] sube los estands pendientes sin el estado local de sincronización', async () => {
    const stand: Stand = { ...DEMO_STANDS[0], sync_status: 'PENDING' };

    await source.upsertStands([stand]);

    expect(mockUpserts).toHaveLength(1);
    expect(mockUpserts[0].table).toBe('stands');
    expect(mockUpserts[0].rows[0]).toEqual(remoteStand(0));
    expect(mockUpserts[0].rows[0]).not.toHaveProperty('sync_status');
  });

  it('[US-03.4] sin estands pendientes no llama a Supabase', async () => {
    await source.upsertStands([]);
    expect(mockUpserts).toHaveLength(0);
  });

  it('[US-03.4] un error de Supabase al subir se propaga para reintentar', async () => {
    mockUpsertError = { message: 'permission denied' };

    await expect(source.upsertStands([{ ...DEMO_STANDS[0], sync_status: 'PENDING' }])).rejects.toThrow(
      'No se pudieron sincronizar los estands pendientes: permission denied',
    );
  });

  it('[US-12.2] descarga áreas poligonales y las valida', async () => {
    const area = [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 25, y: 40 }];
    mockTables.zones = [{ ...remoteZone(0), area_json: area }];

    const snapshot = await source.fetchSnapshot();

    expect(snapshot.zones[0].area).toEqual(area);
    mockTables.zones = [{ ...remoteZone(0), area_json: [{ x: -1, y: 10 }, ...area.slice(1)] }];
    await expect(source.fetchSnapshot()).rejects.toThrow('sala inválida');
  });

  it('[US-12.2] sube sala y área sin campos de sincronización ni updated_at', async () => {
    const zone: Zone = {
      ...DEMO_ZONES[0],
      current_capacity: 0,
      evento_id: DEMO_STANDS[0].evento_id,
      area: [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 25, y: 40 }],
      sync_status: 'PENDING',
    };

    await source.upsertZones([zone]);

    expect(mockUpserts).toHaveLength(1);
    expect(mockUpserts[0].table).toBe('zones');
    expect(mockUpserts[0].rows[0]).toMatchObject({
      id: zone.id,
      evento_id: zone.evento_id,
      area_json: zone.area,
    });
    expect(mockUpserts[0].rows[0]).not.toHaveProperty('sync_status');
    expect(mockUpserts[0].rows[0]).not.toHaveProperty('updated_at');
    expect(mockUpserts[0].rows[0]).not.toHaveProperty('creado_por');
  });
});
