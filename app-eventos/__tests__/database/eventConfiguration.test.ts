import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  actualizarConfiguracionEvento,
  getEventos,
  insertEvent,
  type NuevoEvento,
} from '../../src/database/eventQueries';
import type { EventMapStoragePort } from '../../src/database/eventMapFileStorage';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import { initializeDatabase, runMigrations } from '../../src/database/initializeDatabase';
import { createTempDatabase } from '../helpers/sqliteHarness';

const EVENT_ID = 'e0000000-0000-4000-8000-000000000022';
const ADMIN: PerfilActivo = {
  id: 'd1000000-0000-4000-8000-000000000011',
  nombre: 'Elena',
  email: 'elena@example.test',
  rol: 'ADMIN',
  evento: null,
};
const EVENTO: NuevoEvento = {
  id: EVENT_ID,
  titulo: 'Evento editable',
  fecha_inicio: '2026-11-20T10:00:00.000Z',
  fecha_fin: '2026-11-20T11:00:00.000Z',
  ubicacion: 'Recinto',
  descripcion: null,
  codigo: 'ABC234',
  codigo_staff: 'XYZ789',
  organizador_id: ADMIN.id,
  aforo_global: 500,
};
const IMAGE = { uri: 'file:///cache/nuevo-plano.jpg', mimeType: 'image/jpeg', sizeBytes: 1200 };
const OLD_PATH = `${EVENT_ID}/f0000000-0000-4000-8000-000000000001.jpg`;
const OLD_URI = 'file:///documents/plano-anterior.jpg';
const NEW_URI = 'file:///documents/plano-nuevo.jpg';

describe('editar aforo y plano del evento', () => {
  let temp: ReturnType<typeof createTempDatabase>;

  beforeEach(async () => {
    temp = createTempDatabase();
    await initializeDatabase(temp.database);
    await runMigrations(temp.database);
    temp.sqlite.exec('DELETE FROM stands; DELETE FROM eventos;');
    await insertEvent(temp.database, EVENTO);
  });

  afterEach(() => {
    temp.cleanup();
  });

  const storage = (
    copyToDocuments: EventMapStoragePort['copyToDocuments'] = async () => NEW_URI,
  ): EventMapStoragePort => ({
    copyToDocuments: jest.fn(copyToDocuments),
    delete: jest.fn(async () => undefined),
  });

  it('guarda el aforo offline y reemplaza el plano sin sobrescribir la ruta remota anterior', async () => {
    await temp.database.runAsync(
      `UPDATE eventos SET mapa_path = ?, mapa_local_uri = ?, mapa_sync_status = 'synced'
       WHERE id = ?`,
      OLD_PATH,
      OLD_URI,
      EVENT_ID,
    );
    const files = storage();

    await actualizarConfiguracionEvento(
      temp.database,
      EVENT_ID,
      ADMIN,
      '275',
      { tipo: 'reemplazar', imagen: IMAGE },
      files,
    );

    const [evento] = await getEventos(temp.database);
    expect(evento).toEqual(expect.objectContaining({
      aforo_global: 275,
      mapa_path: OLD_PATH,
      mapa_local_uri: NEW_URI,
      mapa_sync_status: 'pending',
      mapa_eliminar_pendiente: 0,
      sync_status: 'pending',
    }));
    expect(files.copyToDocuments).toHaveBeenCalledWith(IMAGE, EVENT_ID);
    expect(files.delete).toHaveBeenCalledWith(OLD_URI);
  });

  it('marca la eliminación offline y limpia la URI local sin borrar la ruta remota antes de sincronizar', async () => {
    await temp.database.runAsync(
      `UPDATE eventos SET mapa_path = ?, mapa_local_uri = ?, mapa_sync_status = 'synced'
       WHERE id = ?`,
      OLD_PATH,
      OLD_URI,
      EVENT_ID,
    );
    const files = storage();

    await actualizarConfiguracionEvento(
      temp.database,
      EVENT_ID,
      ADMIN,
      120,
      { tipo: 'quitar' },
      files,
    );

    const [evento] = await getEventos(temp.database);
    expect(evento).toEqual(expect.objectContaining({
      mapa_path: OLD_PATH,
      mapa_local_uri: null,
      mapa_sync_status: 'pending',
      mapa_eliminar_pendiente: 1,
      sync_status: 'pending',
    }));
    expect(files.delete).toHaveBeenCalledWith(OLD_URI);
  });

  it('si falla la copia persistente no actualiza aforo ni plano', async () => {
    const files = storage(async () => {
      throw new Error('almacenamiento no disponible');
    });

    await expect(
      actualizarConfiguracionEvento(
        temp.database,
        EVENT_ID,
        ADMIN,
        275,
        { tipo: 'reemplazar', imagen: IMAGE },
        files,
      ),
    ).rejects.toThrow('almacenamiento no disponible');

    const [evento] = await getEventos(temp.database);
    expect(evento.aforo_global).toBe(500);
    expect(evento.sync_status).toBe('pending');
    expect(evento.mapa_local_uri).toBeNull();
    expect(files.delete).not.toHaveBeenCalled();
  });

  it('rechaza roles distintos del organizador, eventos finalizados y eventos borrados', async () => {
    const staff: PerfilActivo = {
      ...ADMIN,
      id: 'staff-1',
      rol: 'USER',
      evento: { id: EVENT_ID, titulo: EVENTO.titulo, rol: 'STAFF' },
    };
    const files = storage();

    await expect(
      actualizarConfiguracionEvento(temp.database, EVENT_ID, staff, 200, { tipo: 'mantener' }, files),
    ).rejects.toThrow('Solo el ADMIN organizador');
    await expect(
      actualizarConfiguracionEvento(temp.database, EVENT_ID, null, 200, { tipo: 'mantener' }, files),
    ).rejects.toThrow('Solo el ADMIN organizador');

    await temp.database.runAsync(
      'UPDATE eventos SET finalizado_at = ? WHERE id = ?',
      '2026-11-20T11:00:00.000Z',
      EVENT_ID,
    );
    await expect(
      actualizarConfiguracionEvento(temp.database, EVENT_ID, ADMIN, 200, { tipo: 'mantener' }, files),
    ).rejects.toThrow('Solo el ADMIN organizador');

    await temp.database.runAsync(
      'UPDATE eventos SET finalizado_at = NULL, deleted_at = ? WHERE id = ?',
      '2026-11-20T11:00:00.000Z',
      EVENT_ID,
    );
    await expect(
      actualizarConfiguracionEvento(temp.database, EVENT_ID, ADMIN, 200, { tipo: 'mantener' }, files),
    ).rejects.toThrow('Solo el ADMIN organizador');
  });
});
