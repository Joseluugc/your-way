import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MapScreen from '../../src/screens/MapScreen';
import type { PerfilActivo, RolEvento } from '../../src/domain/auth/authTypes';
import { MAP_SEED_EVENT_IDS } from '../../src/domain/map/mapMockData';
import { syncEventos } from '../../src/sync/eventosSync';
import { createAppDatabase } from '../helpers/appDatabase';
import { mockEventosRemote } from '../helpers/fakeSupabase';
import { plain } from '../helpers/sqliteHarness';

/**
 * Integración de la pantalla del mapa: hooks, repositorios y dominio reales sobre una base
 * SQLite de prueba. Solo se simulan la red, Supabase y el proveedor de avisos.
 */
let mockDatabase: unknown = null;
let mockNetwork = { isConnected: false, isInternetReachable: false };
const mockPublishAlert = jest.fn(async () => undefined);
// Spec 09b: el mapa depende del perfil (evento y rol en el evento).
const miembro = (rol: RolEvento, eventoId: string = MAP_SEED_EVENT_IDS[0]): PerfilActivo => ({
  id: 'd1000000-0000-4000-8000-000000000001',
  nombre: 'Prueba',
  email: 'p@t.com',
  rol: 'USER',
  evento: { id: eventoId, titulo: 'Evento', rol },
});
const ADMIN: PerfilActivo = {
  id: 'd1000000-0000-4000-8000-000000000011',
  nombre: 'Elena',
  email: 'e@t.com',
  rol: 'ADMIN',
  evento: null,
};
let mockPerfil: PerfilActivo = miembro('ATTENDEE');

jest.mock('expo-sqlite', () => ({
  useSQLiteContext: () => mockDatabase,
  addDatabaseChangeListener: () => ({ remove: () => undefined }),
}));
jest.mock('expo-network', () => ({ useNetworkState: () => mockNetwork }));
jest.mock('../../src/lib/supabase', () => require('../helpers/fakeSupabase').fakeSupabaseModule);
jest.mock('../../src/sync/eventosSync', () => ({ syncEventos: jest.fn() }));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
// Spec 16: el bloque de la pegatina NFC usa el lector y la sincronización; su lógica la cubren
// tests/etiquetaEstand.test.mjs y tests/syncEtiquetasEstand.test.mjs.
jest.mock('../../src/components/EtiquetaNfcEstand', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ standId }: { standId: string }) => <Text>{`Etiqueta NFC del estand ${standId}`}</Text>,
    EtiquetaNfcEstandNuevo: () => <Text>Etiqueta NFC del estand nuevo</Text>,
  };
});
jest.mock('../../src/providers/SyncProvider', () => ({
  useSync: () => ({ requestSync: jest.fn() }),
}));
jest.mock('../../src/providers/NotificationProvider', () => ({
  useEventNotifications: () => ({
    notifications: [],
    unreadCount: 0,
    permissionState: 'granted',
    isOnline: false,
    canSimulate: false,
    error: null,
    requestPermission: jest.fn(),
    openSettings: jest.fn(),
    markRead: jest.fn(),
    markAllRead: jest.fn(),
    publishAlert: mockPublishAlert,
    simulateNotification: jest.fn(),
  }),
}));

const mockedSyncEventos = jest.mocked(syncEventos);

describe('[US-03.1] [US-03.2] [US-03.4] pantalla del mapa', () => {
  let temp: Awaited<ReturnType<typeof createAppDatabase>>;

  beforeEach(async () => {
    mockNetwork = { isConnected: false, isInternetReachable: false };
    mockPerfil = miembro('ATTENDEE');
    mockEventosRemote.reset();
    temp = await createAppDatabase();
    mockDatabase = temp.database;
  });

  afterEach(() => {

    temp.cleanup();

  });

  const renderLoaded = async () => {
    await render(<MapScreen />);
    await waitFor(() => expect(screen.getByText('Sala al 69%')).toBeOnTheScreen());
  };

  it('[US-03.4] sin conexión muestra el plano guardado en el dispositivo', async () => {
    await renderLoaded();

    expect(screen.getByText('Sin conexión')).toBeOnTheScreen();
    expect(screen.getByText(/último dato conocido, no es tiempo real/)).toBeOnTheScreen();
    expect(screen.getByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Estand: Tecnología Verde. Pulsa para ver su ficha.')).toBeOnTheScreen();
  });

  it('[US-03.2] lista cada sala con su aforo, su nivel en texto y su icono', async () => {
    await renderLoaded();

    expect(screen.getByText('69 / 100 asistentes · Disponible (69%)')).toBeOnTheScreen();
    expect(screen.getByText('70 / 100 asistentes · Ocupación media (70%)')).toBeOnTheScreen();
    expect(screen.getByText('95 / 100 asistentes · Completo (95%)')).toBeOnTheScreen();
    expect(screen.getAllByText('Sin datos').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Aforo: Completo').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Aforo: Disponible').length).toBeGreaterThan(0);
  });

  it('[US-03.1] [US-09b.2] el selector solo ofrece el evento del perfil y sus estands', async () => {
    mockPerfil = miembro('ATTENDEE', MAP_SEED_EVENT_IDS[1]);
    await render(<MapScreen />);

    await waitFor(() =>
      expect(
        screen.getByLabelText('Estand: Laboratorio Creativo. Pulsa para ver su ficha.'),
      ).toBeOnTheScreen(),
    );
    expect(screen.getByLabelText('Evento Taller de Networking')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Evento Presentación Your Way')).toBeNull();
    expect(screen.queryByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.')).toBeNull();
    expect(screen.queryByLabelText('Añadir sala')).toBeNull();
  });

  it('[US-09b.2] el ADMIN organizador ve su evento activo y la edición de estands', async () => {
    temp.sqlite.exec(`UPDATE eventos SET organizador_id = '${ADMIN.id}' WHERE id = '${MAP_SEED_EVENT_IDS[0]}'`);
    mockPerfil = ADMIN;
    await renderLoaded();

    expect(screen.getByLabelText('Evento Presentación Your Way')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Evento Taller de Networking')).toBeNull();
    expect(screen.getByText('＋ Añadir estand')).toBeOnTheScreen();
    expect(screen.getByLabelText('Añadir sala')).toBeOnTheScreen();
  });

  it('[US-09b.2] el ADMIN organizador guarda un estand como lo haría el STAFF', async () => {
    temp.sqlite.exec(`UPDATE eventos SET organizador_id = '${ADMIN.id}' WHERE id = '${MAP_SEED_EVENT_IDS[0]}'`);
    mockPerfil = ADMIN;
    await renderLoaded();
    await fireEvent.press(screen.getByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.'));
    await fireEvent.press(screen.getByText('Editar ubicación y datos'));
    await fireEvent.changeText(screen.getByLabelText('Nombre del estand'), 'Innovación ADMIN');
    await fireEvent.press(screen.getByText('Guardar'));

    await waitFor(() => expect(screen.queryByText('Editar estand')).toBeNull());
    const [row] = plain(
      temp.sqlite
        .prepare("SELECT name, sync_status FROM stands WHERE id = '550e8400-e29b-41d4-a716-446655440001'")
        .all(),
    );
    expect(row).toEqual({ name: 'Innovación ADMIN', sync_status: 'PENDING' });
  });

  it('[US-03.1] al tocar un estand abre su ficha y se puede cerrar', async () => {
    await renderLoaded();

    await fireEvent.press(screen.getByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.'));

    expect(screen.getByText('Posición en el plano: 12.5, 18')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Cerrar'));
    await waitFor(() => expect(screen.queryByText('Posición en el plano: 12.5, 18')).toBeNull());
  });

  it('[US-03.2] al tocar una sala su ficha muestra el aforo y el nivel', async () => {
    await renderLoaded();

    const [zone] = screen.getAllByLabelText(/^Sala Sala al 95%/);
    await fireEvent.press(zone);

    const sheetDetails = screen.getAllByText('95 / 100 asistentes · Completo (95%)');
    expect(sheetDetails.length).toBeGreaterThanOrEqual(2);
  });

  it('[US-03.1] el zoom se puede ampliar y reducir', async () => {
    await renderLoaded();

    await fireEvent.press(screen.getByLabelText('Aumentar zoom del mapa'));
    expect(screen.getByLabelText(/^Zoom \d+ por ciento$/)).not.toHaveAccessibleName('Zoom 100 por ciento');
    await fireEvent.press(screen.getByLabelText('Reducir zoom del mapa'));
    expect(screen.getByLabelText('Zoom 100 por ciento')).toBeOnTheScreen();
  });

  it('[US-03.4] "Sincronizar ahora" sin red avisa de que se conservan los datos locales', async () => {
    await renderLoaded();

    await fireEvent.press(screen.getByText('Sincronizar ahora'));

    await waitFor(() =>
      expect(screen.getByText(/Se conservan y muestran los datos guardados/)).toBeOnTheScreen(),
    );
    expect(screen.getByText('Sala al 69%')).toBeOnTheScreen();
  });

  it('[US-03.4] si la sincronización falla con red, mantiene los datos locales y lo indica', async () => {
    mockNetwork = { isConnected: true, isInternetReachable: true };
    mockedSyncEventos.mockRejectedValue(new Error('Supabase caído'));

    await renderLoaded();

    await waitFor(() =>
      expect(screen.getByText(/No se pudo sincronizar el mapa; se mantienen los datos locales/)).toBeOnTheScreen(),
    );
    expect(screen.getByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.')).toBeOnTheScreen();
  });

  it('[US-03.4] [US-08.4] un ATTENDEE no ve la gestión de estands ni puede cambiar de rol', async () => {
    await renderLoaded();

    expect(screen.queryByText('＋ Añadir estand')).toBeNull();
    expect(screen.queryByText('STAFF · gestionar')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.'));
    expect(screen.queryByText('Editar ubicación y datos')).toBeNull();
  });

  it('[US-12.3] STAFF solo ve borrar en preparación para los elementos que creó y el bloqueo offline no persiste', async () => {
    mockPerfil = miembro('STAFF');
    temp.sqlite.exec(`
      UPDATE eventos SET abierto_at = NULL WHERE id = '${MAP_SEED_EVENT_IDS[0]}';
      UPDATE stands SET creado_por = '${mockPerfil.id}'
      WHERE id = '550e8400-e29b-41d4-a716-446655440001';
    `);
    await renderLoaded();
    await fireEvent.press(screen.getByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.'));
    expect(screen.getByLabelText('Borrar estand Innovación Digital')).toBeOnTheScreen();

    await fireEvent.press(screen.getByLabelText('Borrar estand Innovación Digital'));
    await fireEvent.press(screen.getByLabelText('Confirmar borrado'));

    expect(await screen.findByText('Necesitas conexión para borrar')).toBeOnTheScreen();
    expect(mockEventosRemote.rpcCalls).toHaveLength(0);
    expect(
      temp.sqlite
        .prepare("SELECT deleted_at FROM stands WHERE id = '550e8400-e29b-41d4-a716-446655440001'")
        .get()?.deleted_at,
    ).toBeNull();

    await fireEvent.press(screen.getByText('Cancelar'));
    await fireEvent.press(screen.getByLabelText('Estand: Tecnología Verde. Pulsa para ver su ficha.'));
    expect(screen.queryByLabelText('Borrar estand Tecnología Verde')).toBeNull();
  });

  it('[US-12.3] nadie ve borrar cuando el evento está abierto', async () => {
    mockPerfil = miembro('STAFF');
    temp.sqlite.exec(`
      UPDATE eventos SET abierto_at = '2026-12-01T10:00:00.000Z' WHERE id = '${MAP_SEED_EVENT_IDS[0]}';
      UPDATE stands SET creado_por = '${mockPerfil.id}'
      WHERE id = '550e8400-e29b-41d4-a716-446655440001';
    `);
    await renderLoaded();
    await fireEvent.press(screen.getByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.'));
    expect(screen.queryByLabelText('Borrar estand Innovación Digital')).toBeNull();
  });

  it('[US-12.3] el ADMIN organizador puede borrar cualquier estand en preparación usando la RPC', async () => {
    mockNetwork = { isConnected: true, isInternetReachable: true };
    mockPerfil = ADMIN;
    temp.sqlite.exec(`
      UPDATE eventos
      SET organizador_id = '${ADMIN.id}', abierto_at = NULL
      WHERE id = '${MAP_SEED_EVENT_IDS[0]}';
    `);
    await renderLoaded();
    await fireEvent.press(screen.getByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.'));
    await fireEvent.press(screen.getByLabelText('Borrar estand Innovación Digital'));
    await fireEvent.press(screen.getByLabelText('Confirmar borrado'));

    await waitFor(() =>
      expect(mockEventosRemote.rpcCalls).toEqual([
        {
          functionName: 'borrar_stand',
          parameters: { p_stand_id: '550e8400-e29b-41d4-a716-446655440001' },
        },
      ]),
    );
    await waitFor(() =>
      expect(
        temp.sqlite
          .prepare("SELECT deleted_at FROM stands WHERE id = '550e8400-e29b-41d4-a716-446655440001'")
          .get()?.deleted_at,
      ).toBe('2026-12-01T10:00:00.000Z'),
    );
    await waitFor(() =>
      expect(screen.queryByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.')).toBeNull(),
    );
  });

  it('[US-03.4] STAFF no puede guardar un estand sin nombre', async () => {
    mockPerfil = miembro('STAFF');
    await renderLoaded();
    await fireEvent.press(screen.getByText('＋ Añadir estand'));

    expect(screen.getByText('Nuevo estand')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Guardar'));

    await waitFor(() =>
      expect(screen.getByText('Escribe un nombre para el estand.')).toBeOnTheScreen(),
    );
    await fireEvent.press(screen.getByText('Cancelar'));
    expect(screen.queryByText('Nuevo estand')).toBeNull();
  });

  it('[US-03.4] STAFF edita un estand y queda pendiente de sincronizar en SQLite', async () => {
    mockPerfil = miembro('STAFF');
    await renderLoaded();
    await fireEvent.press(screen.getByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.'));
    await fireEvent.press(screen.getByText('Editar ubicación y datos'));

    expect(screen.getByText('Editar estand')).toBeOnTheScreen();
    // Spec 16: quien gestiona el evento ve la pegatina NFC del estand en su ficha.
    expect(screen.getByText('Etiqueta NFC del estand 550e8400-e29b-41d4-a716-446655440001')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Nombre del estand'), 'Innovación 2.0');
    await fireEvent.press(screen.getByText('Guardar'));

    await waitFor(() => expect(screen.queryByText('Editar estand')).toBeNull());
    const [row] = plain(
      temp.sqlite
        .prepare("SELECT name, sync_status FROM stands WHERE id = '550e8400-e29b-41d4-a716-446655440001'")
        .all(),
    );
    expect(row).toEqual({ name: 'Innovación 2.0', sync_status: 'PENDING' });
  });

  it('[US-12.2] STAFF dibuja un polígono en el plano y lo persiste pendiente en SQLite', async () => {
    mockPerfil = miembro('STAFF');
    await renderLoaded();

    await fireEvent.press(screen.getByLabelText('Añadir sala'));
    await fireEvent.changeText(screen.getByLabelText('Nombre de la sala'), 'Sala dibujada');
    await fireEvent.changeText(screen.getByLabelText('Aforo máximo'), '120');
    await fireEvent.press(screen.getByLabelText('Dibujar área de la sala'));

    let canvas = screen.getByLabelText('Añadir o mover un punto del área de la sala tocando el plano');
    await fireEvent.press(canvas, { nativeEvent: { locationX: 0.26, locationY: 0.241 } });
    await fireEvent.press(canvas, { nativeEvent: { locationX: 0.58, locationY: 0.241 } });
    expect(screen.getByTestId('map-zone-area-preview')).toBeOnTheScreen();
    await fireEvent.press(canvas, { nativeEvent: { locationX: 0.42, locationY: 0.413 } });

    expect(screen.getByText('Área de la sala: 3 puntos (mínimo 3, máximo 20)')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('Terminar de dibujar el área de la sala'));
    await fireEvent.press(screen.getByLabelText('Guardar sala'));

    await waitFor(() =>
      expect(
        temp.sqlite.prepare("SELECT area_json, sync_status FROM zones WHERE name = 'Sala dibujada'").get(),
      ).toEqual({
        area_json: '[{"x":20,"y":20},{"x":60,"y":20},{"x":40,"y":60}]',
        sync_status: 'PENDING',
      }),
    );

    await fireEvent.press(screen.getAllByLabelText(/^Sala Sala dibujada/)[0]);
    await fireEvent.press(screen.getByLabelText('Editar ubicación y datos de la sala Sala dibujada'));
    await fireEvent.changeText(screen.getByLabelText('Nombre de la sala'), 'Sala editada');
    await fireEvent.changeText(screen.getByLabelText('Aforo máximo'), '90');
    await fireEvent.press(screen.getByLabelText('Eliminar vértice 3 de la sala'));
    await fireEvent.press(screen.getByLabelText('Añadir vértices al área de la sala'));
    canvas = screen.getByLabelText('Añadir o mover un punto del área de la sala tocando el plano');
    await fireEvent.press(canvas, { nativeEvent: { locationX: 0.58, locationY: 0.413 } });
    await fireEvent.press(screen.getByLabelText('Terminar de dibujar el área de la sala'));
    await fireEvent.press(screen.getByLabelText('Guardar sala'));

    await waitFor(() =>
      expect(
        temp.sqlite.prepare("SELECT name, max_capacity, area_json, sync_status FROM zones WHERE name = 'Sala editada'").get(),
      ).toEqual({
        name: 'Sala editada',
        max_capacity: 90,
        area_json: '[{"x":20,"y":20},{"x":60,"y":20},{"x":60,"y":60}]',
        sync_status: 'PENDING',
      }),
    );
  });
});
