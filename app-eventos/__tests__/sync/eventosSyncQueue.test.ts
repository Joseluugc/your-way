import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  applyRemoteEventos,
  deleteEvent,
  getEventos,
  getEventosCursor,
  getPendingEventos,
  insertEvent,
  type NuevoEvento,
} from '../../src/database/eventQueries';
import { initializeDatabase, runMigrations } from '../../src/database/initializeDatabase';
import { syncEventos } from '../../src/sync/eventosSync';
import { mockEventosRemote } from '../helpers/fakeSupabase';
import { createTempDatabase, plain } from '../helpers/sqliteHarness';

// Sin Supabase ni red real: la cola se prueba contra un doble en memoria.
jest.mock('../../src/lib/supabase', () => require('../helpers/fakeSupabase').fakeSupabaseModule);
// Bytes aleatorios de Node en lugar del módulo nativo de expo-crypto.
jest.mock('../../src/lib/bytesAleatorios', () => ({
  bytesAleatorios: (cantidad: number) => require('node:crypto').randomBytes(cantidad),
}));

const EVENTO: NuevoEvento = {
  id: 'e0000000-0000-4000-8000-000000000001',
  titulo: 'Charla offline',
  fecha_inicio: '2026-11-20T10:00:00.000Z',
  fecha_fin: '2026-11-20T11:00:00.000Z',
  ubicacion: 'Sala 1',
  descripcion: null,
  codigo: 'ABC234',
  codigo_staff: 'XYZ789',
  organizador_id: 'd1000000-0000-4000-8000-000000000011',
  aforo_global: 500,
};

describe('[US-07.1] [US-07.2] [US-07.3] cola de sincronización offline → online', () => {
  let temp: ReturnType<typeof createTempDatabase>;

  beforeEach(async () => {
    mockEventosRemote.reset();
    temp = createTempDatabase();
    await initializeDatabase(temp.database);
    await runMigrations(temp.database);
    // Partimos de una base sin los eventos de ejemplo de las migraciones.
    temp.sqlite.exec('DELETE FROM stands; DELETE FROM eventos;');
  });

  afterEach(() => {

    temp.cleanup();

  });

  const localRow = (id: string) =>
    plain(
      temp.sqlite.prepare('SELECT id, titulo, sync_status, deleted_at FROM eventos WHERE id = ?').all(id),
    )[0] as { id: string; titulo: string; sync_status: string; deleted_at: string | null } | undefined;

  it('[US-07.3] un evento creado sin red queda pending', async () => {
    mockEventosRemote.online = false;
    await insertEvent(temp.database, EVENTO);

    await expect(syncEventos(temp.database)).rejects.toThrow('Network request failed');

    expect(localRow(EVENTO.id)?.sync_status).toBe('pending');
    expect((await getPendingEventos(temp.database)).map((row) => row.id)).toEqual([EVENTO.id]);
    expect(mockEventosRemote.rows.size).toBe(0);
  });

  it('[US-08.2] sin sesión la sincronización se omite sin error y el evento sigue pending', async () => {
    mockEventosRemote.hasSession = false;
    await insertEvent(temp.database, EVENTO);

    await expect(syncEventos(temp.database)).resolves.toEqual({ conflictoEventoActivo: false });

    expect(localRow(EVENTO.id)?.sync_status).toBe('pending');
    expect(mockEventosRemote.upserts).toEqual([]);

    // Tras iniciar sesión se sube lo pendiente.
    mockEventosRemote.hasSession = true;
    await syncEventos(temp.database);
    expect(localRow(EVENTO.id)?.sync_status).toBe('synced');
  });

  it('[US-07.1] tras una subida correcta el evento pasa a synced', async () => {
    await insertEvent(temp.database, EVENTO);

    await syncEventos(temp.database);

    expect(localRow(EVENTO.id)?.sync_status).toBe('synced');
    expect(mockEventosRemote.rows.get(EVENTO.id)).toMatchObject({ id: EVENTO.id, titulo: EVENTO.titulo });
    expect(await getPendingEventos(temp.database)).toEqual([]);
  });

  it('[TASK-34] la subida incluye aforo_global y mapa_path, pero no updated_at', async () => {
    await insertEvent(temp.database, EVENTO);
    await syncEventos(temp.database);

    const [uploaded] = mockEventosRemote.upserts[0];
    expect(uploaded).toMatchObject({
      aforo_global: EVENTO.aforo_global,
      mapa_path: null,
      abierto_at: null,
      organizador_id: EVENTO.organizador_id,
    });
    expect(uploaded).not.toHaveProperty('updated_at');
    expect(uploaded).not.toHaveProperty('sync_status');
  });

  it('[TASK-34] la bajada conserva aforo_global y mapa_path remotos', async () => {
    const remote = {
      ...EVENTO,
      aforo_global: 742,
      mapa_path: `${EVENTO.id}/mapa-remoto.png`,
      abierto_at: '2026-11-20T11:00:00.000Z',
      updated_at: '2026-11-20T12:00:00.000Z',
      deleted_at: null,
      finalizado_at: null,
    };

    await applyRemoteEventos(temp.database, [remote]);

    const [downloaded] = await getEventos(temp.database);
    expect(downloaded).toMatchObject({
      aforo_global: 742,
      mapa_path: `${EVENTO.id}/mapa-remoto.png`,
      organizador_id: EVENTO.organizador_id,
    });
  });

  it('[US-07.3] un fallo de red durante la subida deja el evento pending', async () => {
    await insertEvent(temp.database, EVENTO);
    mockEventosRemote.failNextUpsert();

    await expect(syncEventos(temp.database)).resolves.toEqual({ conflictoEventoActivo: false });

    expect(localRow(EVENTO.id)?.sync_status).toBe('pending');
    expect(mockEventosRemote.rows.size).toBe(0);
  });

  it('[US-07.1] al volver la red se sube lo que quedó pendiente', async () => {
    mockEventosRemote.online = false;
    await insertEvent(temp.database, EVENTO);
    await expect(syncEventos(temp.database)).rejects.toThrow();

    mockEventosRemote.online = true;
    await syncEventos(temp.database);

    expect(localRow(EVENTO.id)?.sync_status).toBe('synced');
    expect(mockEventosRemote.rows.has(EVENTO.id)).toBe(true);
  });

  it('[US-07.2] una fila remota no sobrescribe una local pending', async () => {
    await insertEvent(temp.database, EVENTO);

    await applyRemoteEventos(temp.database, [
      {
        ...EVENTO,
        mapa_path: null,
        abierto_at: null,
        titulo: 'Versión de otro dispositivo',
        updated_at: '2026-11-20T12:00:00.000Z',
        deleted_at: null,
        finalizado_at: null,
      },
    ]);

    expect(localRow(EVENTO.id)).toMatchObject({ titulo: EVENTO.titulo, sync_status: 'pending' });
  });

  it('[US-07.2] al sincronizar gana la versión local pendiente y llega al servidor', async () => {
    mockEventosRemote.writeFromOtherDevice({ ...EVENTO, mapa_path: null, titulo: 'Versión de otro dispositivo', deleted_at: null });
    await insertEvent(temp.database, EVENTO);

    await syncEventos(temp.database);

    expect(localRow(EVENTO.id)).toMatchObject({ titulo: EVENTO.titulo, sync_status: 'synced' });
    expect(mockEventosRemote.rows.get(EVENTO.id)?.titulo).toBe(EVENTO.titulo);
  });

  it('[US-07.1] repetir la sincronización no duplica filas', async () => {
    await insertEvent(temp.database, EVENTO);

    await syncEventos(temp.database);
    await syncEventos(temp.database);
    await syncEventos(temp.database);

    expect(mockEventosRemote.rows.size).toBe(1);
    const localCount = temp.sqlite.prepare('SELECT COUNT(*) AS n FROM eventos').get() as { n: number };
    expect(localCount.n).toBe(1);
    expect(mockEventosRemote.upserts).toHaveLength(1);
  });

  it('[US-07.1] dos peticiones simultáneas no suben el evento dos veces', async () => {
    await insertEvent(temp.database, EVENTO);

    await Promise.all([syncEventos(temp.database), syncEventos(temp.database)]);

    expect(mockEventosRemote.rows.size).toBe(1);
    expect(mockEventosRemote.upserts).toHaveLength(1);
  });

  it('[US-07.2] baja los eventos nuevos y los borrados de otros dispositivos', async () => {
    const otro = { ...EVENTO, id: 'e0000000-0000-4000-8000-000000000002', titulo: 'Remoto' };
    mockEventosRemote.writeFromOtherDevice({ ...otro, mapa_path: null, deleted_at: null });

    await syncEventos(temp.database);
    expect((await getEventos(temp.database)).map((row) => row.titulo)).toEqual(['Remoto']);
    expect(localRow(otro.id)?.sync_status).toBe('synced');

    mockEventosRemote.writeFromOtherDevice({ ...otro, mapa_path: null, deleted_at: '2026-11-20T13:00:00.000Z' });
    await syncEventos(temp.database);
    expect(await getEventos(temp.database)).toEqual([]);
  });

  it('[US-07.1] un borrado local se sube como borrado lógico', async () => {
    await insertEvent(temp.database, EVENTO);
    await syncEventos(temp.database);

    await deleteEvent(temp.database, EVENTO.id);
    expect(localRow(EVENTO.id)?.sync_status).toBe('pending');
    await syncEventos(temp.database);

    expect(mockEventosRemote.rows.get(EVENTO.id)?.deleted_at).not.toBeNull();
    expect(localRow(EVENTO.id)?.sync_status).toBe('synced');
  });
});

describe('[US-09b.1] subida de eventos con códigos (Spec 09b)', () => {
  let temp: ReturnType<typeof createTempDatabase>;
  const OTRO: NuevoEvento = {
    ...EVENTO,
    id: 'e0000000-0000-4000-8000-000000000002',
    titulo: 'Otro evento',
    fecha_inicio: '2026-11-21T10:00:00.000Z',
    fecha_fin: '2026-11-21T11:00:00.000Z',
    codigo: 'DEF567',
    codigo_staff: 'GHJ234',
    aforo_global: EVENTO.aforo_global,
  };

  beforeEach(async () => {
    mockEventosRemote.reset();
    temp = createTempDatabase();
    await initializeDatabase(temp.database);
    await runMigrations(temp.database);
    temp.sqlite.exec('DELETE FROM stands; DELETE FROM eventos;');
  });

  afterEach(() => {
    temp.cleanup();
  });

  const localRow = (id: string) =>
    plain(
      temp.sqlite
        .prepare('SELECT titulo, codigo, codigo_staff, organizador_id, finalizado_at, sync_status FROM eventos WHERE id = ?')
        .all(id),
    )[0] as Record<string, string | null> | undefined;

  it('sube los códigos y el organizador, y no envía finalizado_at', async () => {
    await insertEvent(temp.database, EVENTO);
    await syncEventos(temp.database);

    const [subido] = mockEventosRemote.upserts[0];
    expect(subido).toMatchObject({
      codigo: EVENTO.codigo,
      codigo_staff: EVENTO.codigo_staff,
      organizador_id: EVENTO.organizador_id,
    });
    expect(subido).not.toHaveProperty('finalizado_at');
  });

  it('baja finalizado_at y los códigos de un evento remoto', async () => {
    mockEventosRemote.writeFromOtherDevice({
      ...EVENTO,
      mapa_path: null,
      deleted_at: null,
      finalizado_at: '2026-11-20T15:00:00.000Z',
    });

    await syncEventos(temp.database);

    expect(localRow(EVENTO.id)).toEqual({
      titulo: EVENTO.titulo,
      codigo: EVENTO.codigo,
      codigo_staff: EVENTO.codigo_staff,
      organizador_id: EVENTO.organizador_id,
      finalizado_at: '2026-11-20T15:00:00.000Z',
      sync_status: 'synced',
    });
  });

  it('ante un código repetido (23505) asigna códigos nuevos y la fila sigue pending', async () => {
    await insertEvent(temp.database, EVENTO);
    mockEventosRemote.rejectNextUpsertWith(
      '23505',
      'duplicate key value violates unique constraint "eventos_codigo_key"',
    );

    await expect(syncEventos(temp.database)).resolves.toEqual({ conflictoEventoActivo: false });

    const fila = localRow(EVENTO.id);
    expect(fila?.sync_status).toBe('pending');
    expect(fila?.codigo).toMatch(/^[A-Z2-9]{6}$/);
    expect(fila?.codigo_staff).toMatch(/^[A-Z2-9]{6}$/);
    expect(fila?.codigo).not.toBe(EVENTO.codigo);
    expect(fila?.codigo).not.toBe(fila?.codigo_staff);

    // En la siguiente sincronización se sube con los códigos nuevos.
    await syncEventos(temp.database);
    expect(localRow(EVENTO.id)?.sync_status).toBe('synced');
    expect(mockEventosRemote.rows.get(EVENTO.id)?.codigo).toBe(fila?.codigo);
  });

  it('con otro evento activo en el servidor la fila sigue pending, se avisa y no se cambian los códigos', async () => {
    await insertEvent(temp.database, EVENTO);
    mockEventosRemote.rejectNextUpsertWith(
      '23505',
      'duplicate key value violates unique constraint "eventos_un_activo_por_admin"',
    );

    await expect(syncEventos(temp.database)).resolves.toEqual({ conflictoEventoActivo: true });

    expect(localRow(EVENTO.id)).toMatchObject({
      codigo: EVENTO.codigo,
      codigo_staff: EVENTO.codigo_staff,
      sync_status: 'pending',
    });
    expect(mockEventosRemote.rows.size).toBe(0);
  });

  it('un conflicto en un evento no impide subir los demás', async () => {
    await insertEvent(temp.database, EVENTO);
    await insertEvent(temp.database, OTRO);
    mockEventosRemote.rejectNextUpsertWith(
      '23505',
      'duplicate key value violates unique constraint "eventos_un_activo_por_admin"',
    );

    await syncEventos(temp.database);

    const estados = [localRow(EVENTO.id)?.sync_status, localRow(OTRO.id)?.sync_status].sort();
    expect(estados).toEqual(['pending', 'synced']);
  });

  it('un rechazo RLS deja el evento pending sin bloquear la descarga', async () => {
    await insertEvent(temp.database, EVENTO);
    const remoto = {
      ...EVENTO,
      id: 'e0000000-0000-4000-8000-000000000003',
      organizador_id: 'd1000000-0000-4000-8000-000000000012',
      mapa_path: null,
      abierto_at: null,
      updated_at: '2026-11-21T10:00:00.000Z',
      deleted_at: null,
      finalizado_at: null,
    };
    mockEventosRemote.writeFromOtherDevice(remoto);
    mockEventosRemote.rejectNextUpsertWith('42501', 'new row violates row-level security policy');
    expect(await getEventosCursor(temp.database)).toBeNull();
    expect(mockEventosRemote.select(['id', 'titulo'], null, 1000).data).toEqual([
      { id: remoto.id, titulo: remoto.titulo },
    ]);

    await expect(syncEventos(temp.database)).resolves.toEqual({ conflictoEventoActivo: false });
    expect(localRow(EVENTO.id)?.sync_status).toBe('pending');
    expect(localRow(remoto.id)?.titulo).toBe(remoto.titulo);
  });

  it('no intenta subir eventos de ejemplo ni pendientes de otra cuenta', async () => {
    mockEventosRemote.authUserId = 'd1000000-0000-4000-8000-000000000099';
    await insertEvent(temp.database, EVENTO);

    await syncEventos(temp.database);

    expect(mockEventosRemote.upserts).toEqual([]);
    expect(localRow(EVENTO.id)?.sync_status).toBe('pending');
  });
});
