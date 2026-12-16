import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  actualizarConfiguracionEvento,
  getEventos,
  insertEvent,
  type NuevoEvento,
} from '../../src/database/eventQueries';
import type { EventMapStoragePort } from '../../src/database/eventMapFileStorage';
import { initializeDatabase, runMigrations } from '../../src/database/initializeDatabase';
import { syncEventos } from '../../src/sync/eventosSync';
import type { EventMapSyncPorts } from '../../src/sync/eventMapsSync';
import { mockEventosRemote } from '../helpers/fakeSupabase';
import { createTempDatabase } from '../helpers/sqliteHarness';

jest.mock('../../src/lib/supabase', () => require('../helpers/fakeSupabase').fakeSupabaseModule);
jest.mock('../../src/lib/bytesAleatorios', () => ({
  bytesAleatorios: (cantidad: number) => require('node:crypto').randomBytes(cantidad),
}));

const EVENTO: NuevoEvento = {
  id: 'e0000000-0000-4000-8000-000000000001',
  titulo: 'Evento con plano',
  fecha_inicio: '2026-11-20T10:00:00.000Z',
  fecha_fin: '2026-11-20T11:00:00.000Z',
  ubicacion: 'Recinto',
  descripcion: null,
  codigo: 'ABC234',
  codigo_staff: 'XYZ789',
  organizador_id: 'd1000000-0000-4000-8000-000000000011',
  aforo_global: 500,
};
const IMAGEN = { uri: 'file:///cache/seleccion.jpg', mimeType: 'image/jpeg', sizeBytes: 1200 };
const FILE_ID = 'f0000000-0000-4000-8000-000000000001';
const LOCAL_URI = `file:///documents/mapa-${EVENTO.id}-${FILE_ID}.jpg`;
const REMOTE_PATH = `${EVENTO.id}/${FILE_ID}.jpg`;
const PREVIOUS_REMOTE_PATH = `${EVENTO.id}/f0000000-0000-4000-8000-000000000009.jpg`;

describe('sync de planos de evento', () => {
  let temp: ReturnType<typeof createTempDatabase>;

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

  function localImageStorage(): EventMapStoragePort {
    return {
      copyToDocuments: async () => LOCAL_URI,
      delete: async () => undefined,
    };
  }

  it('sube primero el evento, luego el binario y finalmente confirma mapa_path en remoto y SQLite', async () => {
    await insertEvent(temp.database, EVENTO, IMAGEN, localImageStorage());
    const steps: string[] = [];
    const ports: EventMapSyncPorts = {
      remote: {
        ensureEvent: async (evento) => {
          expect(mockEventosRemote.rows.has(evento.id)).toBe(true);
          steps.push('evento');
        },
        upload: async (path, uri, mime) => {
          expect(path).toBe(REMOTE_PATH);
          expect(uri).toBe(LOCAL_URI);
          expect(mime).toBe('image/jpeg');
          steps.push('binario');
        },
        updateMapPath: async () => {
          steps.push('mapa_path');
          const remoteEvent = mockEventosRemote.rows.get(EVENTO.id);
          if (!remoteEvent) throw new Error('El evento remoto no existe');
          mockEventosRemote.rows.set(EVENTO.id, { ...remoteEvent, mapa_path: REMOTE_PATH });
        },
        deleteMapObject: async () => undefined,
        createSignedUrl: async () => 'https://storage.invalid/signed',
      },
      files: {
        exists: () => true,
        delete: async () => undefined,
        downloadToDocuments: async () => LOCAL_URI,
      },
    };

    await syncEventos(temp.database, ports);

    expect(steps).toEqual(['evento', 'binario', 'mapa_path']);
    expect(mockEventosRemote.rows.get(EVENTO.id)?.mapa_path).toBe(REMOTE_PATH);
    expect(await getEventos(temp.database)).toEqual([
      expect.objectContaining({
        id: EVENTO.id,
        mapa_path: REMOTE_PATH,
        mapa_local_uri: LOCAL_URI,
        mapa_sync_status: 'synced',
        sync_status: 'synced',
      }),
    ]);
  });

  it('no intenta subir el plano de un evento de otra cuenta y ese evento no frena el propio', async () => {
    const AJENO: NuevoEvento = {
      ...EVENTO,
      id: 'e0000000-0000-4000-8000-000000000002',
      codigo: 'DEF234',
      codigo_staff: 'UVW789',
      organizador_id: 'd1000000-0000-4000-8000-000000000012',
    };
    await insertEvent(temp.database, AJENO, IMAGEN, localImageStorage());
    await insertEvent(temp.database, EVENTO, IMAGEN, localImageStorage());
    const subidos: string[] = [];
    const ports: EventMapSyncPorts = {
      remote: {
        ensureEvent: async (evento) => {
          // La RLS rechazaría el evento de otro organizador.
          if (evento.id === AJENO.id) throw new Error('42501');
          subidos.push(evento.id);
        },
        upload: async () => undefined,
        updateMapPath: async (eventId, path) => {
          const remoto = mockEventosRemote.rows.get(eventId);
          if (remoto) mockEventosRemote.rows.set(eventId, { ...remoto, mapa_path: path });
        },
        deleteMapObject: async () => undefined,
        createSignedUrl: async () => 'https://storage.invalid/signed',
      },
      files: { exists: () => true, delete: async () => undefined, downloadToDocuments: async () => LOCAL_URI },
    };

    await syncEventos(temp.database, ports);

    expect(subidos).toEqual([EVENTO.id]);
    const eventos = await getEventos(temp.database);
    expect(eventos.find((e) => e.id === EVENTO.id)?.mapa_sync_status).toBe('synced');
    expect(eventos.find((e) => e.id === AJENO.id)?.mapa_sync_status).toBe('pending');
  });

  it('si falla Storage, conserva el evento remoto y la copia local pendiente para reintentar', async () => {
    await insertEvent(temp.database, EVENTO, IMAGEN, localImageStorage());
    const steps: string[] = [];
    const ports: EventMapSyncPorts = {
      remote: {
        ensureEvent: async () => {
          steps.push('evento');
        },
        upload: async () => {
          steps.push('binario');
          throw new Error('Storage temporalmente no disponible');
        },
        updateMapPath: async () => {
          steps.push('mapa_path');
        },
        deleteMapObject: async () => undefined,
        createSignedUrl: async () => 'https://storage.invalid/signed',
      },
      files: {
        exists: () => true,
        delete: async () => undefined,
        downloadToDocuments: async () => LOCAL_URI,
      },
    };

    await expect(syncEventos(temp.database, ports)).resolves.toEqual({ conflictoEventoActivo: false });

    expect(steps).toEqual(['evento', 'binario']);
    expect(mockEventosRemote.rows.has(EVENTO.id)).toBe(true);
    expect(mockEventosRemote.rows.get(EVENTO.id)?.mapa_path).toBeNull();
    expect(await getEventos(temp.database)).toEqual([
      expect.objectContaining({
        id: EVENTO.id,
        mapa_local_uri: LOCAL_URI,
        mapa_sync_status: 'pending',
        sync_status: 'pending',
      }),
    ]);
  });

  it('si falla la actualización de mapa_path, reutiliza la misma ruta al reintentar', async () => {
    await insertEvent(temp.database, EVENTO, IMAGEN, localImageStorage());
    const steps: string[] = [];
    let failPathUpdate = true;
    const ports: EventMapSyncPorts = {
      remote: {
        ensureEvent: async () => {
          steps.push('evento');
        },
        upload: async (path) => {
          steps.push(`binario:${path}`);
        },
        updateMapPath: async (_eventId, path) => {
          steps.push(`mapa_path:${path}`);
          if (failPathUpdate) {
            failPathUpdate = false;
            throw new Error('No se pudo actualizar el evento remoto');
          }
          const remoteEvent = mockEventosRemote.rows.get(EVENTO.id);
          if (!remoteEvent) throw new Error('El evento remoto no existe');
          mockEventosRemote.rows.set(EVENTO.id, { ...remoteEvent, mapa_path: path });
        },
        deleteMapObject: async () => undefined,
        createSignedUrl: async () => 'https://storage.invalid/signed',
      },
      files: {
        exists: () => true,
        delete: async () => undefined,
        downloadToDocuments: async () => LOCAL_URI,
      },
    };

    await expect(syncEventos(temp.database, ports)).resolves.toEqual({ conflictoEventoActivo: false });
    expect(await getEventos(temp.database)).toEqual([
      expect.objectContaining({ mapa_local_uri: LOCAL_URI, mapa_sync_status: 'pending' }),
    ]);

    await syncEventos(temp.database, ports);

    expect(steps).toEqual([
      'evento',
      `binario:${REMOTE_PATH}`,
      `mapa_path:${REMOTE_PATH}`,
      'evento',
      `binario:${REMOTE_PATH}`,
      `mapa_path:${REMOTE_PATH}`,
    ]);
    expect(await getEventos(temp.database)).toEqual([
      expect.objectContaining({
        mapa_path: REMOTE_PATH,
        mapa_local_uri: LOCAL_URI,
        mapa_sync_status: 'synced',
      }),
    ]);
  });

  it('al reemplazar sube el nuevo mapa, actualiza la ruta y después elimina el objeto anterior', async () => {
    await insertEvent(temp.database, EVENTO, IMAGEN, localImageStorage());
    await temp.database.runAsync(
      'UPDATE eventos SET mapa_path = ? WHERE id = ?',
      PREVIOUS_REMOTE_PATH,
      EVENTO.id,
    );
    const steps: string[] = [];
    const ports: EventMapSyncPorts = {
      remote: {
        ensureEvent: async () => { steps.push('evento'); },
        upload: async (path) => { steps.push(`subir:${path}`); },
        updateMapPath: async (_eventId, path) => {
          steps.push(`ruta:${path}`);
        },
        deleteMapObject: async (path) => { steps.push(`borrar:${path}`); },
        createSignedUrl: async () => 'https://storage.invalid/signed',
      },
      files: {
        exists: () => true,
        delete: async () => undefined,
        downloadToDocuments: async () => LOCAL_URI,
      },
    };

    await syncEventos(temp.database, ports);

    expect(steps).toEqual([
      'evento',
      `subir:${REMOTE_PATH}`,
      `ruta:${REMOTE_PATH}`,
      `borrar:${PREVIOUS_REMOTE_PATH}`,
    ]);
    expect(await getEventos(temp.database)).toEqual([
      expect.objectContaining({
        mapa_path: REMOTE_PATH,
        mapa_local_uri: LOCAL_URI,
        mapa_sync_status: 'synced',
      }),
    ]);
  });

  it('al quitar un plano confirma mapa_path null antes de eliminar el objeto remoto', async () => {
    await insertEvent(temp.database, EVENTO);
    await temp.database.runAsync(
      `UPDATE eventos SET mapa_path = ?, mapa_sync_status = 'synced' WHERE id = ?`,
      PREVIOUS_REMOTE_PATH,
      EVENTO.id,
    );
    const files: EventMapStoragePort = {
      copyToDocuments: async () => LOCAL_URI,
      delete: async () => undefined,
    };
    await actualizarConfiguracionEvento(
      temp.database,
      EVENTO.id,
      {
        id: EVENTO.organizador_id ?? '',
        nombre: 'Elena',
        email: 'elena@example.test',
        rol: 'ADMIN',
        evento: null,
      },
      500,
      { tipo: 'quitar' },
      files,
    );

    const steps: string[] = [];
    const ports: EventMapSyncPorts = {
      remote: {
        ensureEvent: async () => undefined,
        upload: async () => undefined,
        updateMapPath: async (_eventId, path) => { steps.push(`ruta:${path}`); },
        deleteMapObject: async (path) => { steps.push(`borrar:${path}`); },
        createSignedUrl: async () => 'https://storage.invalid/signed',
      },
      files: {
        exists: () => false,
        delete: async () => undefined,
        downloadToDocuments: async () => LOCAL_URI,
      },
    };

    await syncEventos(temp.database, ports);

    expect(steps).toEqual([`ruta:null`, `borrar:${PREVIOUS_REMOTE_PATH}`]);
    expect(await getEventos(temp.database)).toEqual([
      expect.objectContaining({
        mapa_path: null,
        mapa_local_uri: null,
        mapa_sync_status: 'none',
        mapa_eliminar_pendiente: 0,
        sync_status: 'synced',
      }),
    ]);
  });

  it('descarga una signed URL a una URI persistente y nunca la almacena en SQLite', async () => {
    mockEventosRemote.writeFromOtherDevice({
      ...EVENTO,
      mapa_path: REMOTE_PATH,
      finalizado_at: null,
      deleted_at: null,
    });
    const signedUrl = 'https://storage.invalid/signed?token=short-lived';
    const downloadFile = jest.fn(async (url: string) => {
      expect(url).toBe(signedUrl);
      return 'file:///documents/mapa-remoto.jpg';
    });
    const ports: EventMapSyncPorts = {
      remote: {
        ensureEvent: async () => undefined,
        upload: async () => undefined,
        updateMapPath: async () => undefined,
        deleteMapObject: async () => undefined,
        createSignedUrl: async () => signedUrl,
      },
      files: {
        exists: () => false,
        delete: async () => undefined,
        downloadToDocuments: downloadFile,
      },
    };

    await syncEventos(temp.database, ports);

    expect(downloadFile).toHaveBeenCalledTimes(1);
    expect(await getEventos(temp.database)).toEqual([
      expect.objectContaining({
        id: EVENTO.id,
        mapa_path: REMOTE_PATH,
        mapa_local_uri: 'file:///documents/mapa-remoto.jpg',
        mapa_sync_status: 'synced',
      }),
    ]);
    expect(JSON.stringify(await getEventos(temp.database))).not.toContain('short-lived');
  });
});
