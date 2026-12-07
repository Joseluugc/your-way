import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import IndexRoute from '../../src/app/(tabs)/index';
import MapaRoute from '../../src/app/(tabs)/mapa';
import CreateEventScreen from '../../src/screens/CreateEventScreen';
import { createAppDatabase } from '../helpers/appDatabase';
import {
  findContrastIssues,
  findUnlabeledInteractive,
  formatContrastIssues,
  type HostNode,
} from '../helpers/accessibilityAudit';

/**
 * Auditoría automática de accesibilidad (Spec 06, US-06.3) de las rutas `index` y `mapa`
 * y del formulario de creación de eventos, en varios estados (modales y formularios abiertos).
 */
let mockDatabase: unknown = null;
// Spec 09b: el perfil decide el evento visible y la edición (ATTENDEE, STAFF o ADMIN).
type MockPerfil = {
  id: string;
  nombre: string;
  email: string;
  rol: 'ADMIN' | 'USER';
  evento: { id: string; titulo: string; rol: 'ATTENDEE' | 'STAFF' } | null;
};
const miembroDemo = (rol: 'ATTENDEE' | 'STAFF'): MockPerfil => ({
  id: 'u1',
  nombre: 'Prueba',
  email: 'p@t.com',
  rol: 'USER',
  evento: { id: '00000000-0000-4000-8000-000000000001', titulo: 'Presentación Your Way', rol },
});
let mockPerfil: MockPerfil = miembroDemo('ATTENDEE');

jest.mock('expo-sqlite', () => ({
  useSQLiteContext: () => mockDatabase,
  addDatabaseChangeListener: () => ({ remove: () => undefined }),
}));
jest.mock('expo-network', () => ({
  useNetworkState: () => ({ isConnected: false, isInternetReachable: false }),
}));
jest.mock('../../src/lib/supabase', () => require('../helpers/fakeSupabase').fakeSupabaseModule);
jest.mock('../../src/providers/SyncProvider', () => ({
  useSync: () => ({ requestSync: jest.fn(), lastSyncedAt: null }),
}));
// Spec 16: el formulario de estand nuevo pinta el bloque de la pegatina NFC con el lector.
jest.mock('../../src/providers/NfcReaderProvider', () => ({
  useNfcReader: () => ({
    reader: {
      getAvailability: async () => 'READY',
      readTag: async () => {
        throw new Error('La auditoría no lee etiquetas.');
      },
      cancel: async () => {},
    },
  }),
}));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
// El Resumen lee el ranking de stands por `GamificationProvider` (Spec 14b, US-14b.6), que esta
// auditoría no monta: un ranking vacío basta para revisar etiquetas y contraste. Objeto estable
// para que el efecto de carga no se repita en cada render.
jest.mock('../../src/providers/GamificationProvider', () => {
  const ranking = { getStandRanking: async () => [], getLastUpdatedAt: async () => null };
  return { useGamification: () => ({ ranking }) };
});
jest.mock('../../src/providers/NotificationProvider', () => ({
  useEventNotifications: () => ({
    notifications: [],
    unreadCount: 0,
    permissionState: 'undetermined',
    isOnline: false,
    canSimulate: false,
    error: null,
    requestPermission: jest.fn(),
    openSettings: jest.fn(),
    markRead: jest.fn(),
    markAllRead: jest.fn(),
    publishAlert: jest.fn(async () => undefined),
    simulateNotification: jest.fn(),
  }),
}));

const root = () => screen.container as unknown as HostNode;

function expectAccessible(state: string) {
  const unlabeled = findUnlabeledInteractive(root());
  const contrast = formatContrastIssues(findContrastIssues(root()));
  expect({ state, unlabeled, contrast }).toEqual({ state, unlabeled: [], contrast: [] });
}

describe('[US-06.3] auditoría de accesibilidad de las pantallas', () => {
  let temp: Awaited<ReturnType<typeof createAppDatabase>>;

  beforeEach(async () => {
    mockPerfil = miembroDemo('ATTENDEE');
    temp = await createAppDatabase();
    mockDatabase = temp.database;
  });

  afterEach(() => {
    temp.cleanup();
  });

  it('[US-06.3] ruta index (dashboard): etiquetas y contraste', async () => {
    // El dashboard se audita como ADMIN con su evento activo y sus dos códigos (Spec 09b).
    // Sin red: miembros con aviso.
    mockPerfil = { id: 'admin-1', nombre: 'Irene', email: 'i@t.com', rol: 'ADMIN', evento: null };
    temp.sqlite.exec(`
      INSERT INTO eventos (
        id, titulo, fecha_inicio, fecha_fin, ubicacion, codigo, codigo_staff, organizador_id,
        updated_at, sync_status
      ) VALUES (
        'evento-irene', 'Feria Irene', '2026-12-01T10:00:00.000Z', '2026-12-01T12:00:00.000Z',
        'Sala', 'ABC234', 'XYZ789', 'admin-1', '2026-11-30T10:00:00.000Z', 'synced'
      );
    `);
    await render(<IndexRoute />);
    // Solo sus eventos: «Feria Irene» sale en la tarjeta del evento activo y en la lista.
    await waitFor(() => expect(screen.getAllByText('Feria Irene').length).toBeGreaterThan(0));
    expect(screen.getByText('QR para asistentes')).toBeOnTheScreen();
    expectAccessible('dashboard');

    await fireEvent.press(screen.getByText('+ Crear Nuevo Evento'));
    expectAccessible('dashboard con el formulario de evento abierto');
  });

  it('[US-06.3] ruta mapa: etiquetas y contraste', async () => {
    await render(<MapaRoute />);
    await waitFor(() => expect(screen.getByText('Sala al 69%')).toBeOnTheScreen());
    expectAccessible('mapa');

    await fireEvent.press(screen.getByLabelText('Estand: Innovación Digital. Pulsa para ver su ficha.'));
    expectAccessible('mapa con la ficha de un estand');
    await fireEvent.press(screen.getAllByLabelText('Cerrar ficha')[0]);

    await fireEvent.press(screen.getAllByLabelText(/^Sala Sala al 95%/)[0]);
    expectAccessible('mapa con la ficha de una sala');
    await fireEvent.press(screen.getAllByLabelText('Cerrar ficha')[0]);

    await fireEvent.press(screen.getByLabelText('Abrir centro de avisos. 0 sin leer'));
    expectAccessible('mapa con el centro de avisos abierto');
  });

  it('[US-06.3] ruta mapa en modo STAFF con el formulario de estand: etiquetas y contraste', async () => {
    mockPerfil = miembroDemo('STAFF');
    await render(<MapaRoute />);
    await waitFor(() => expect(screen.getByText('Sala al 69%')).toBeOnTheScreen());
    await fireEvent.press(screen.getByText('＋ Añadir estand'));
    expectAccessible('mapa STAFF con formulario de estand');
  });

  it('[US-06.3] formulario de creación de eventos: etiquetas y contraste', async () => {
    await render(<CreateEventScreen />);
    expectAccessible('formulario de evento');
  });
});
