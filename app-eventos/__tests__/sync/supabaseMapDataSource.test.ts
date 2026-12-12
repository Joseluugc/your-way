import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { SupabaseMapDataSource } from '../../src/sync/supabaseMapDataSource';
import { DEMO_EVENTO, DEMO_STANDS, DEMO_USERS, DEMO_ZONES } from '../../src/database/demoSeedData';
import type { Stand, Zone } from '../../src/domain/map/mapTypes';

/**
 * Doble del cliente de Supabase para las tablas del plano: devuelve las filas configuradas
 * por tabla (respetando `range` e `in`) y registra las subidas.
 */
type Row = Record<string, unknown>;
const mockTables: Record<string, Row[]> = {};
const mockUpserts: { table: string; rows: Row[] }[] = [];
const mockInserts: { table: string; rows: Row[] }[] = [];
const mockUpdates: { table: string; id: string; values: Row }[] = [];
const mockRpcCalls: { functionName: string; parameters: Record<string, string> }[] = [];
let mockUpsertError: { message: string } | null = null;
let mockInsertError: { message: string } | null = null;
let mockUpdateError: { message: string } | null = null;
let mockRpcError: { message: string } | null = null;
// Error de lectura por tabla (p. ej. `stand_retos` sin crear: PGRST205).
const mockTableErrors: Record<string, { code: string; message: string }> = {};
let mockRpcData: unknown = { resultado: 'borrado', deleted_at: '2026-12-01T10:00:00.000Z' };

jest.mock('../../src/lib/supabase', () => {
  class Query {
    private from = 0;
    private to = Number.POSITIVE_INFINITY;
    private filtro: { columna: string; valores: string[] } | null = null;
    private idFiltro: string | null = null;
    private updateValues: Row | null = null;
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
    eq(columna: string, valor: string) {
      if (columna === 'id') this.idFiltro = valor;
      return this;
    }
    is() {
      return this;
    }
    order() {
      return this;
    }
    insert(rows: Row[]) {
      mockInserts.push({ table: this.table, rows });
      return Promise.resolve({ error: mockInsertError });
    }
    update(values: Row) {
      this.updateValues = values;
      return this;
    }
    upsert(rows: Row[]) {
      mockUpserts.push({ table: this.table, rows });
      return Promise.resolve({ error: mockUpsertError });
    }
    then(resolve: (value: { data: Row[]; error: { message: string } | null }) => unknown) {
      let rows = mockTables[this.table] ?? [];
      const filtro = this.filtro;
      if (filtro) rows = rows.filter((row) => filtro.valores.includes(row[filtro.columna] as string));
      if (this.idFiltro) rows = rows.filter((row) => row.id === this.idFiltro);
      if (this.updateValues && !mockUpdateError) {
        rows.forEach((row) => Object.assign(row, this.updateValues));
        mockUpdates.push({ table: this.table, id: this.idFiltro ?? '', values: this.updateValues });
      }
      return Promise.resolve({
        data: this.updateValues && mockUpdateError ? [] : rows.slice(this.from, this.to + 1),
        error: this.updateValues ? mockUpdateError : (mockTableErrors[this.table] ?? null),
      }).then(resolve);
    }
  }
  return {
    ensureSession: async () => true,
    supabase: {
      from: (table: string) => new Query(table),
      rpc: (functionName: string, parameters: Record<string, string>) => {
        // Spec 15 (US-15.7): la RPC de miembros devuelve filas y se pagina como una tabla.
        if (functionName === 'miembros_de_eventos_gestionados') return new Query(functionName);
        mockRpcCalls.push({ functionName, parameters });
        return Promise.resolve({ data: mockRpcData, error: mockRpcError });
      },
    },
  };
});

const remoteStand = (index: number) => {
  const { id, name, owner_id, map_x, map_y, evento_id, zone_id } = DEMO_STANDS[index];
  return { id, name, owner_id, map_x, map_y, evento_id, zone_id, creado_por: null, deleted_at: null };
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
  const { id, name, email } = DEMO_USERS[index];
  return { id, name, email, role: 'USER', created_at: '2026-11-15T09:00:00.000Z' };
};
const remoteMember = (index: number) => ({
  user_id: DEMO_USERS[index].id,
  rol: DEMO_USERS[index].role,
  evento_id: DEMO_EVENTO.id,
});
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
    mockInserts.length = 0;
    mockUpdates.length = 0;
    mockRpcCalls.length = 0;
    mockUpsertError = null;
    mockInsertError = null;
    mockUpdateError = null;
    mockRpcError = null;
    mockRpcData = { resultado: 'borrado', deleted_at: '2026-12-01T10:00:00.000Z' };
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

    const usuario = snapshot.users.find((user) => user.id === DEMO_USERS[carlos].id);
    expect(usuario?.role).toBe('ATTENDEE');
    expect(usuario?.evento_id).toBeNull();
  });

  it('[US-01.3] guarda el evento del que es miembro cada usuario', async () => {
    const snapshot = await source.fetchSnapshot();

    expect(snapshot.users.every((user) => user.evento_id === DEMO_EVENTO.id)).toBe(true);
  });

  it('[US-09b.2] rechaza un miembro de evento con un rol desconocido', async () => {
    mockTables.evento_miembros = [{ user_id: DEMO_USERS[0].id, rol: 'ADMIN', evento_id: DEMO_EVENTO.id }];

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

  it('[US-15.7] no pide la empresa ni el LinkedIn de nadie', async () => {
    mockTables.users = DEMO_USERS.map((_, index) => ({ ...remoteUser(index), company: 'Filtrada' }));

    const snapshot = await source.fetchSnapshot();

    expect(snapshot.users.length).toBeGreaterThan(0);
    for (const usuario of snapshot.users) {
      expect(usuario).not.toHaveProperty('company');
      expect(usuario).not.toHaveProperty('linkedin_url');
    }
  });

  it('[US-15.7] sin eventos gestionados no trae la lista de miembros', async () => {
    const snapshot = await source.fetchSnapshot();

    expect(snapshot.miembros_gestionados).toBeUndefined();
  });

  it('[US-15.7] baja los miembros de cada evento gestionado con su rol, por páginas', async () => {
    const otroEvento = 'e2000000-0000-4000-8000-000000000001';
    mockTables.miembros_de_eventos_gestionados = [
      ...Array.from({ length: 501 }, (_, index) => ({
        evento_id: DEMO_EVENTO.id,
        user_id: `f0000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        name: `Miembro ${index}`,
        email: `miembro${index}@yourway.demo`,
        rol: index === 0 ? 'STAFF' : 'ATTENDEE',
        created_at: '2026-11-15T09:00:00.000Z',
      })),
      // Evento gestionado sin miembros: llega con user_id nulo.
      { evento_id: otroEvento, user_id: null, name: null, email: null, rol: null, created_at: null },
    ];

    const snapshot = await source.fetchSnapshot();

    const porEvento = Object.fromEntries(
      (snapshot.miembros_gestionados ?? []).map(({ evento_id, miembros }) => [evento_id, miembros]),
    );
    expect(porEvento[DEMO_EVENTO.id]).toHaveLength(501);
    expect(porEvento[DEMO_EVENTO.id][0]).toEqual({
      id: 'f0000000-0000-4000-8000-000000000000',
      name: 'Miembro 0',
      email: 'miembro0@yourway.demo',
      role: 'STAFF',
      created_at: '2026-11-15T09:00:00.000Z',
      evento_id: DEMO_EVENTO.id,
    });
    expect(porEvento[otroEvento]).toEqual([]);
  });

  it('[US-15.7] sin la RPC de miembros en el servidor sincroniza el resto del mapa', async () => {
    mockTableErrors.miembros_de_eventos_gestionados = { code: 'PGRST202', message: 'Could not find the function' };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const snapshot = await source.fetchSnapshot();

      expect(snapshot.miembros_gestionados).toBeUndefined();
      expect(snapshot.stands).toHaveLength(2);
    } finally {
      warn.mockRestore();
      delete mockTableErrors.miembros_de_eventos_gestionados;
    }
  });

  it('[US-15.7] rechaza un miembro gestionado con un rol desconocido', async () => {
    mockTables.miembros_de_eventos_gestionados = [{
      evento_id: DEMO_EVENTO.id,
      user_id: DEMO_USERS[0].id,
      name: 'Ana',
      email: 'ana@yourway.demo',
      rol: 'ADMIN',
      created_at: null,
    }];

    await expect(source.fetchSnapshot()).rejects.toThrow('miembro de evento con datos inválidos');
  });

  it('[US-03.4] rechaza un usuario relacionado con datos inválidos', async () => {
    // Carlos, dueño de los estands: un usuario relacionado con el snapshot.
    const carlos = DEMO_USERS.findIndex((user) => user.id === DEMO_STANDS[0].owner_id);
    mockTables.users = [{ ...remoteUser(carlos), name: null }];

    await expect(source.fetchSnapshot()).rejects.toThrow('usuario relacionado con datos inválidos');
  });

  it('[US-03.4] actualiza estands existentes sin ejecutar la policy de inserción', async () => {
    const stand: Stand = { ...DEMO_STANDS[0], sync_status: 'PENDING' };

    await source.upsertStands([stand]);

    expect(mockUpdates).toEqual([{
      table: 'stands',
      id: stand.id,
      values: {
        name: stand.name,
        owner_id: stand.owner_id,
        map_x: stand.map_x,
        map_y: stand.map_y,
        evento_id: stand.evento_id,
        zone_id: stand.zone_id,
      },
    }]);
    expect(mockInserts).toHaveLength(0);
    expect(mockUpserts).toHaveLength(0);
  });

  it('[US-12.3] sube explícitamente zone_id al asignar una sala y al dejar el estand suelto', async () => {
    const assignedStand: Stand = {
      ...DEMO_STANDS[0],
      zone_id: DEMO_ZONES[0].id,
      sync_status: 'PENDING',
    };
    const unassignedStand: Stand = {
      ...DEMO_STANDS[2],
      zone_id: null,
      sync_status: 'PENDING',
    };

    await source.upsertStands([assignedStand, unassignedStand]);

    expect(mockUpdates.map(({ id, values }) => ({ id, zone_id: values.zone_id }))).toEqual([
      { id: assignedStand.id, zone_id: DEMO_ZONES[0].id },
      { id: unassignedStand.id, zone_id: null },
    ]);
  });

  it('[US-12.3] inserta solo los estands nuevos y deja que el servidor asigne la autoría si falta', async () => {
    const newStand: Stand = {
      ...DEMO_STANDS[0],
      id: '650e8400-e29b-41d4-a716-446655440999',
      zone_id: null,
      creado_por: null,
      sync_status: 'PENDING',
    };

    await source.upsertStands([newStand]);

    expect(mockInserts).toHaveLength(1);
    expect(mockInserts[0].rows[0]).toEqual({
      id: newStand.id,
      name: newStand.name,
      owner_id: newStand.owner_id,
      map_x: newStand.map_x,
      map_y: newStand.map_y,
      evento_id: newStand.evento_id,
      zone_id: null,
    });
    expect(mockUpdates).toHaveLength(0);
  });

  it('[US-12.3] preserva creado_por al actualizar un estand existente', async () => {
    mockTables.stands = [{
      ...remoteStand(0),
      creado_por: DEMO_USERS[0].id,
      deleted_at: '2026-12-01T10:00:00.000Z',
    }];
    const snapshot = await source.fetchSnapshot();
    expect(snapshot.stands[0].creado_por).toBe(DEMO_USERS[0].id);
    expect(snapshot.stands[0].deleted_at).toBe('2026-12-01T10:00:00.000Z');
    await source.upsertStands([{ ...DEMO_STANDS[0], creado_por: DEMO_USERS[0].id, sync_status: 'PENDING' }]);
    expect(mockUpdates[0].values).not.toHaveProperty('creado_por');
    expect(mockTables.stands[0].creado_por).toBe(DEMO_USERS[0].id);
    expect(mockUpdates[0].values).not.toHaveProperty('deleted_at');
  });

  it('[US-12.3] borra stands y salas solo mediante sus RPC y devuelve el timestamp remoto', async () => {
    await expect(source.deleteStand(DEMO_STANDS[0].id)).resolves.toBe('2026-12-01T10:00:00.000Z');
    await expect(source.deleteZone(DEMO_ZONES[0].id)).resolves.toBe('2026-12-01T10:00:00.000Z');
    expect(mockRpcCalls).toEqual([
      { functionName: 'borrar_stand', parameters: { p_stand_id: DEMO_STANDS[0].id } },
      { functionName: 'borrar_sala', parameters: { p_zone_id: DEMO_ZONES[0].id } },
    ]);
  });

  it('[US-12.3] propaga errores de RPC y resultados de autorización', async () => {
    mockRpcError = { message: 'connection refused' };
    await expect(source.deleteStand(DEMO_STANDS[0].id)).rejects.toThrow('connection refused');
    mockRpcError = null;
    mockRpcData = { resultado: 'evento_abierto' };
    await expect(source.deleteZone(DEMO_ZONES[0].id)).rejects.toThrow('No se puede borrar con el evento abierto.');
  });

  it('[US-03.4] sin estands pendientes no llama a Supabase', async () => {
    await source.upsertStands([]);
    expect(mockUpserts).toHaveLength(0);
  });

  it('[US-03.4] un error de Supabase al subir se propaga para reintentar', async () => {
    mockUpdateError = { message: 'permission denied' };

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

// Spec 13: retos de los stands en el snapshot del mapa.
describe('[US-13.2] retos de los stands (SupabaseMapDataSource)', () => {
  const source = new SupabaseMapDataSource();
  const RETO = 'e1300000-0000-4000-8000-000000000001';
  const remoteReto = (extra: Row = {}): Row => ({
    id: RETO,
    evento_id: DEMO_STANDS[0].evento_id,
    stand_id: DEMO_STANDS[0].id,
    tipo: 'CUESTIONARIO',
    preguntas_json: [{ enunciado: '¿Qué vende?', opciones: ['Robots', 'Libros'], correcta: 0 }],
    aciertos_minimos: 1,
    segundos_por_pregunta: null,
    minijuego_id: null,
    puntuacion_minima: null,
    limite_segundos: null,
    creado_por: DEMO_STANDS[0].owner_id,
    created_at: '2026-12-04T08:00:00.000Z',
    updated_at: '2026-12-04T08:30:00.000Z',
    deleted_at: null,
    ...extra,
  });

  beforeEach(() => {
    for (const key of Object.keys(mockTables)) delete mockTables[key];
    for (const key of Object.keys(mockTableErrors)) delete mockTableErrors[key];
    mockUpserts.length = 0;
    mockUpsertError = null;
    mockTables.stands = [];
    mockTables.zones = [];
    mockTables.access_logs = [];
    mockTables.users = [];
    mockTables.evento_miembros = [];
  });

  it('[US-13.2] baja los retos con sus metadatos', async () => {
    mockTables.stand_retos = [remoteReto()];

    const snapshot = await source.fetchSnapshot();

    expect(snapshot.stand_retos).toEqual([
      {
        reto: {
          id: RETO,
          standId: DEMO_STANDS[0].id,
          tipo: 'CUESTIONARIO',
          preguntas: [{ enunciado: '¿Qué vende?', opciones: ['Robots', 'Libros'], correcta: 0 }],
          aciertosMinimos: 1,
          segundosPorPregunta: null,
        },
        eventoId: DEMO_STANDS[0].evento_id,
        creadoPor: DEMO_STANDS[0].owner_id,
        createdAt: '2026-12-04T08:00:00.000Z',
        updatedAt: '2026-12-04T08:30:00.000Z',
        deletedAt: null,
      },
    ]);
  });

  it('[US-13.2] omite un reto remoto inválido sin abortar la sincronización', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockTables.stand_retos = [remoteReto({ tipo: 'RULETA' }), remoteReto({ id: 'no-es-uuid' })];

    const snapshot = await source.fetchSnapshot();

    expect(snapshot.stand_retos).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('[US-13.2] sin la tabla stand_retos en el servidor, el snapshot no trae retos', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockTableErrors.stand_retos = { code: 'PGRST205', message: 'no existe' };

    const snapshot = await source.fetchSnapshot();

    expect(snapshot).not.toHaveProperty('stand_retos');
    warn.mockRestore();
  });

  it('[US-13.2] otro error al leer stand_retos aborta la sincronización', async () => {
    mockTableErrors.stand_retos = { code: '42501', message: 'permiso denegado' };

    await expect(source.fetchSnapshot()).rejects.toThrow(/stand_retos/);
  });

  it('[US-13.2] sube los retos sin creado_por ni marcas de tiempo del servidor', async () => {
    await source.upsertRetos([
      {
        reto: {
          id: RETO,
          standId: DEMO_STANDS[0].id,
          tipo: 'MINIJUEGO',
          minijuegoId: 'caida',
          puntuacionMinima: 40,
          limiteSegundos: 60,
        },
        eventoId: DEMO_STANDS[0].evento_id,
        creadoPor: DEMO_STANDS[0].owner_id,
        createdAt: '2026-12-04T08:00:00.000Z',
        updatedAt: '2026-12-04T08:30:00.000Z',
        deletedAt: null,
      },
    ]);

    expect(mockUpserts).toEqual([
      {
        table: 'stand_retos',
        rows: [
          {
            id: RETO,
            evento_id: DEMO_STANDS[0].evento_id,
            stand_id: DEMO_STANDS[0].id,
            tipo: 'MINIJUEGO',
            preguntas_json: null,
            aciertos_minimos: null,
            segundos_por_pregunta: null,
            minijuego_id: 'caida',
            puntuacion_minima: 40,
            limite_segundos: 60,
            deleted_at: null,
          },
        ],
      },
    ]);
  });

  it('[US-13.2] un error al subir los retos se propaga', async () => {
    mockUpsertError = { message: 'RLS' };

    await expect(source.upsertRetos([])).resolves.toBeUndefined();
    await expect(
      source.upsertRetos([
        {
          reto: { id: RETO, standId: DEMO_STANDS[0].id, tipo: 'MINIJUEGO', minijuegoId: 'caida', puntuacionMinima: 1, limiteSegundos: null },
          eventoId: DEMO_STANDS[0].evento_id,
          creadoPor: null,
          createdAt: '2026-12-04T08:00:00.000Z',
          updatedAt: '2026-12-04T08:00:00.000Z',
          deletedAt: null,
        },
      ]),
    ).rejects.toThrow(/retos pendientes/);
  });
});