import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import OrganizerDashboardScreen from '../../src/screens/OrganizerDashboardScreen';
import { MapRepository } from '../../src/database/MapRepository';
import { OrganizerDashboardRepository } from '../../src/database/OrganizerDashboardRepository';
import { getMapSnapshot } from '../../src/domain/map/getMapSnapshot';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import { membresiaRemota } from '../../src/sync/supabaseMembresia';
import { confirmAction, showMessage } from '../../src/utils/dialogs';
import { createAppDatabase } from '../helpers/appDatabase';
import { cacheActiveMemberCount } from '../../src/database/eventMemberCountCache';
import { MAP_SEED_EVENT_IDS } from '../../src/domain/map/mapMockData';

/**
 * Integración del dashboard del organizador: hooks y repositorios reales sobre SQLite de
 * prueba. Se simulan el proveedor de sincronización y los diálogos.
 */
type ChangeListener = (event: { tableName: string }) => void;

let mockDatabase: unknown = null;
const mockListeners = new Set<ChangeListener>();
const mockRequestSync = jest.fn();
const mockSyncEventos = jest.fn(async (_database: unknown) => ({ conflictoEventoActivo: false }));
const mockRequestMediaLibraryPermissionsAsync = jest.fn<() => Promise<{ granted: boolean }>>();
const mockLaunchImageLibraryAsync = jest.fn();
let mockLastSyncedAt: Date | null = null;
let mockConflictoEventoActivo = false;
const ADMIN: PerfilActivo = { id: 'admin-1', nombre: 'Irene', email: 'i@t.com', rol: 'ADMIN', evento: null };
const STAFF: PerfilActivo = {
  id: 'staff-1',
  nombre: 'Hugo',
  email: 'h@t.com',
  rol: 'USER',
  evento: { id: 'evento-irene', titulo: 'Feria Irene', rol: 'STAFF' },
};
let mockPerfil: PerfilActivo = ADMIN;
let mockNetwork = { isConnected: true, isInternetReachable: true };

jest.mock('expo-sqlite', () => ({
  useSQLiteContext: () => mockDatabase,
  addDatabaseChangeListener: (listener: ChangeListener) => {
    mockListeners.add(listener);
    return { remove: () => mockListeners.delete(listener) };
  },
}));
jest.mock('../../src/providers/SyncProvider', () => ({
  useSync: () => ({
    requestSync: mockRequestSync,
    lastSyncedAt: mockLastSyncedAt,
    conflictoEventoActivo: mockConflictoEventoActivo,
  }),
}));
jest.mock('../../src/sync/eventosSync', () => ({
  syncEventos: (database: unknown) => mockSyncEventos(database),
}));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
jest.mock('expo-network', () => ({ useNetworkState: () => mockNetwork }));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: () => mockRequestMediaLibraryPermissionsAsync(),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchImageLibraryAsync(...args),
}));
// Sin Supabase: la membresía remota se simula.
jest.mock('../../src/sync/supabaseMembresia', () => ({
  membresiaRemota: {
    listarMiembros: jest.fn(async () => [
      { userId: 'nora', nombre: 'Nora Sánchez', rol: 'ATTENDEE' },
      { userId: 'hugo', nombre: 'Hugo Prieto', rol: 'STAFF' },
    ]),
    cambiarRol: jest.fn(async () => undefined),
    finalizarEvento: jest.fn(async () => undefined),
    abrirEvento: jest.fn(async () => ({
      resultado: 'abierto',
      abiertoAt: '2026-12-03T10:00:00.000Z',
    })),
  },
}));
// El editor de premios sube con Supabase; aquí solo importa que se abra.
// «Mi pulsera» (Spec 15): solo se comprueba quién ve el acceso; la tarjeta tiene sus tests.
jest.mock('../../src/components/TarjetaMiPulsera', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return () => <Text>Acceso a Mi pulsera</Text>;
});
jest.mock('../../src/components/premios/EditorTramosModal', () => {
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: () => <Text>Editor de premios</Text> };
});
// Ranking real (`SqliteRankingProjection`) sobre la BD de prueba, estable mientras no cambie la BD.
jest.mock('../../src/providers/GamificationProvider', () => {
  const { SqliteRankingProjection } = jest.requireActual<
    typeof import('../../src/database/SqliteRankingProjection')
  >('../../src/database/SqliteRankingProjection');
  let cache: { database: unknown; ranking: unknown } | null = null;
  return {
    useGamification: () => {
      if (cache === null || cache.database !== mockDatabase) {
        cache = {
          database: mockDatabase,
          ranking: new SqliteRankingProjection(mockDatabase as ConstructorParameters<typeof SqliteRankingProjection>[0]),
        };
      }
      return { ranking: cache.ranking };
    },
  };
});
jest.mock('../../src/utils/dialogs', () => ({
  showMessage: jest.fn(),
  // El usuario confirma siempre.
  confirmAction: jest.fn((_title: string, _message: string, _label: string, onConfirm: () => void) =>
    onConfirm(),
  ),
}));

/** Simula el aviso de cambios de `expo-sqlite` (en la app lo emite el motor nativo). */
/** El ADMIN organiza los dos eventos semilla; su evento activo es el primero, el de las salas. */
const organizarEventosSemilla = (sqlite: { exec: (sql: string) => void }) =>
  sqlite.exec("UPDATE eventos SET organizador_id = 'admin-1' WHERE organizador_id IS NULL");

const emitChange = (tableName: string) =>
  act(async () => {
    for (const listener of mockListeners) listener({ tableName });
    await Promise.resolve();
  });

describe('[US-01.3] dashboard del organizador', () => {
  let temp: Awaited<ReturnType<typeof createAppDatabase>>;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockListeners.clear();
    mockLastSyncedAt = null;
    mockSyncEventos.mockClear();
    mockConflictoEventoActivo = false;
    mockPerfil = ADMIN;
    mockNetwork = { isConnected: true, isInternetReachable: true };
    mockRequestMediaLibraryPermissionsAsync.mockResolvedValue({ granted: true });
    temp = await createAppDatabase();
    temp.sqlite.exec(`
      INSERT INTO users (id, name, email, role, evento_id) VALUES
        ('u1', 'Ana', 'a@t.com', 'ATTENDEE', '${MAP_SEED_EVENT_IDS[0]}'),
        ('u2', 'Luis', 'l@t.com', 'ATTENDEE', '${MAP_SEED_EVENT_IDS[0]}'),
        ('u3', 'María', 'm@t.com', 'VIP', '${MAP_SEED_EVENT_IDS[0]}');
      INSERT INTO leads (id, scanner_user_id, scanned_user_id) VALUES ('lead-1', 'u3', 'u1');
    `);
    mockDatabase = temp.database;
  });

  afterEach(() => {

    temp.cleanup();

  });

  const renderLoaded = async () => {
    await render(<OrganizerDashboardScreen />);
    await waitFor(() => expect(screen.getByText('Asistencia')).toBeOnTheScreen());
  };

  it('[US-01.3] resume los datos guardados en el dispositivo', async () => {
    organizarEventosSemilla(temp.sqlite);
    await renderLoaded();

    expect(screen.getByText('USUARIOS')).toBeOnTheScreen();
    expect(screen.getByText('Asistentes')).toBeOnTheScreen();
    expect(screen.getAllByText('VIP').length).toBeGreaterThan(0);
    expect(screen.getByText('Datos locales')).toBeOnTheScreen();
    expect(screen.getByText('Resumen calculado desde la base local del dispositivo.')).toBeOnTheScreen();
  });

  it('[US-01.3] muestra el aforo de cada zona', async () => {
    organizarEventosSemilla(temp.sqlite);
    await renderLoaded();

    expect(screen.getByText('Sala al 95%')).toBeOnTheScreen();
    expect(screen.getByText('95 / 100')).toBeOnTheScreen();
  });

  it('[TASK-27] dashboard y mapa calculan las mismas cifras desde access_logs', async () => {
    const mapSnapshot = await getMapSnapshot(new MapRepository(temp.database));
    const dashboardStats = await new OrganizerDashboardRepository(temp.database).getStats(MAP_SEED_EVENT_IDS[0]);

    expect(dashboardStats.zones.length).toBeGreaterThan(0);
    for (const mapZone of mapSnapshot.zones) {
      const dashboardZone = dashboardStats.zones.find((zone) => zone.id === mapZone.zone.id);
      expect(dashboardZone).toBeDefined();
      expect(dashboardZone?.currentCapacity).toBe(mapZone.current_capacity);
      expect(dashboardZone?.occupancyPercentage).toBe(mapZone.occupancy_percentage);
      expect(dashboardZone?.occupancyLevel).toBe(mapZone.level);
    }
  });

  it('[US-14b.6] el repositorio ya no consulta la tabla antigua ratings', async () => {
    temp.sqlite.exec('DROP TABLE ratings');

    const stats = await new OrganizerDashboardRepository(temp.database).getStats(MAP_SEED_EVENT_IDS[0]);

    expect(stats.totalStands).toBe(stats.stands.length);
    expect(stats.stands[0]).not.toHaveProperty('averageRating');
  });

  it('[TASK-27] recalcula el aforo cuando SQLite recibe un nuevo access_log', async () => {
    organizarEventosSemilla(temp.sqlite);
    await renderLoaded();

    temp.sqlite
      .prepare(
        `INSERT INTO access_logs (id, user_id, zone_id, action, timestamp, updated_at, sync_status)
         VALUES (?, NULL, ?, 'EXIT', ?, ?, 'synced')`,
      )
      .run(
        '650e8400-e29b-41d4-a716-999999999997',
        '550e8400-e29b-41d4-a716-446655440011',
        '2026-11-25T10:00:00.000Z',
        '2026-11-25T10:00:00.000Z',
      );
    await emitChange('access_logs');

    await waitFor(() => expect(screen.getByText('68 / 100')).toBeOnTheScreen());
    expect(screen.getByText('68% ocupado · Verde')).toBeOnTheScreen();
  });

  it('[US-07.1] lista los eventos programados y marca los pendientes de sincronizar', async () => {
    organizarEventosSemilla(temp.sqlite);
    await renderLoaded();

    // «Presentación Your Way» también es el evento activo de la tarjeta superior.
    await waitFor(() => expect(screen.getAllByText('Presentación Your Way').length).toBeGreaterThan(0));
    expect(screen.getByText('Taller de Networking')).toBeOnTheScreen();
    expect(screen.getAllByText('Pendiente de sincronizar')).toHaveLength(2);
  });

  it('[US-07.1] muestra la hora de la última sincronización', async () => {
    mockLastSyncedAt = new Date(2026, 10, 24, 9, 5);
    await renderLoaded();

    expect(screen.getByText(/Última sincronización: 09:05/)).toBeOnTheScreen();
  });

  it('[US-07.1] mantener pulsado un evento lo borra (borrado lógico) y pide sincronizar', async () => {
    organizarEventosSemilla(temp.sqlite);
    await renderLoaded();
    await waitFor(() => expect(screen.getByText('Taller de Networking')).toBeOnTheScreen());

    await fireEvent(screen.getByText('Taller de Networking'), 'longPress');

    expect(jest.mocked(confirmAction)).toHaveBeenCalled();
    await waitFor(() => expect(mockRequestSync).toHaveBeenCalled());
    await emitChange('eventos');
    await waitFor(() => expect(screen.queryByText('Taller de Networking')).toBeNull());

    const row = temp.sqlite
      .prepare("SELECT deleted_at, sync_status FROM eventos WHERE titulo = 'Taller de Networking'")
      .get() as { deleted_at: string | null; sync_status: string };
    expect(row.deleted_at).not.toBeNull();
    expect(row.sync_status).toBe('pending');
  });

  it('[US-01.3] no muestra eventos ni cifras de otro organizador del dispositivo', async () => {
    temp.sqlite.exec("UPDATE eventos SET organizador_id = 'otra-admin' WHERE organizador_id IS NULL");
    await renderLoaded();

    expect(screen.queryByText('Presentación Your Way')).toBeNull();
    expect(screen.queryByText('Taller de Networking')).toBeNull();
    expect(screen.queryByText('Sala al 95%')).toBeNull();
    expect(screen.getByText('Todavía no hay eventos. Crea el primero con el botón de arriba.')).toBeOnTheScreen();
  });

  it('[US-07.1] "+ Crear Nuevo Evento" abre el formulario y "Cancelar" lo cierra', async () => {
    await renderLoaded();

    await fireEvent.press(screen.getByText('+ Crear Nuevo Evento'));
    expect(screen.getByText('Nuevo Evento')).toBeOnTheScreen();
    expect(screen.getByText('Guardar Evento')).toBeOnTheScreen();

    await fireEvent.press(screen.getByText('Cancelar'));
    await waitFor(() => expect(screen.queryByText('Guardar Evento')).toBeNull());
  });

  it('[US-01.3] si la base local falla muestra el error y permite reintentar', async () => {
    // El STAFF tiene evento aunque la lista de eventos no cargue.
    mockPerfil = STAFF;
    const failing = () => Promise.reject(new Error('base corrupta'));
    mockDatabase = {
      getAllAsync: failing,
      getFirstAsync: failing,
      runAsync: failing,
      execAsync: failing,
      withTransactionAsync: failing,
    };
    await render(<OrganizerDashboardScreen />);

    await waitFor(() =>
      expect(screen.getByText('No se pudieron cargar las estadísticas locales.')).toBeOnTheScreen(),
    );
    mockDatabase = temp.database;
    await fireEvent.press(screen.getByText('Reintentar'));
    await waitFor(() => expect(screen.getByText('Asistencia')).toBeOnTheScreen());
  });

  it('[US-09b.1] avisa si el servidor rechazó el evento por tener otro activo', async () => {
    await render(<OrganizerDashboardScreen />);
    expect(screen.queryByText('Ya tienes un evento activo en el servidor')).toBeNull();

    mockConflictoEventoActivo = true;
    await render(<OrganizerDashboardScreen />);
    expect(await screen.findByText('Ya tienes un evento activo en el servidor')).toBeOnTheScreen();
  });

  describe('[US-09b.1] [US-09b.3] [US-09b.4] evento activo del ADMIN', () => {
    const crearEventoDeIrene = () =>
      temp.sqlite.exec(`
        INSERT INTO eventos (
          id, titulo, fecha_inicio, fecha_fin, ubicacion, codigo, codigo_staff, organizador_id,
          aforo_global, updated_at, sync_status
        ) VALUES (
          'evento-irene', 'Feria Irene', '2026-12-01T10:00:00.000Z', '2026-12-01T12:00:00.000Z',
          'Sala', 'ABC234', 'XYZ789', 'admin-1', 500, '2026-11-30T10:00:00.000Z', 'synced'
        );
      `);

    it('muestra los QR de asistentes y de staff con su código debajo', async () => {
      crearEventoDeIrene();
      await renderLoaded();

      expect(await screen.findByText('QR para asistentes')).toBeOnTheScreen();
      expect(screen.getByLabelText('Editar aforo y plano del evento')).toBeOnTheScreen();
      expect(screen.getByText('QR para staff')).toBeOnTheScreen();
      expect(screen.getByText('ABC234')).toBeOnTheScreen();
      expect(screen.getByText('XYZ789')).toBeOnTheScreen();
      expect(screen.getAllByText('¿No se lee el QR? Escribe este código:')).toHaveLength(2);
    });

    it('[US-12.1] el ADMIN organizador confirma y abre el evento en remoto y SQLite', async () => {
      crearEventoDeIrene();
      await renderLoaded();

      expect(await screen.findByLabelText('Abrir evento')).toBeOnTheScreen();
      await fireEvent.press(screen.getByLabelText('Abrir evento'));

      expect(jest.mocked(confirmAction)).toHaveBeenCalledWith(
        'Abrir evento',
        expect.any(String),
        'Abrir evento',
        expect.any(Function),
      );
      await waitFor(() =>
        expect(jest.mocked(membresiaRemota.abrirEvento)).toHaveBeenCalledWith('evento-irene'),
      );
      expect(mockSyncEventos).toHaveBeenCalledWith(temp.database);
      expect(
        temp.sqlite.prepare("SELECT abierto_at FROM eventos WHERE id = 'evento-irene'").get(),
      ).toEqual({ abierto_at: '2026-12-03T10:00:00.000Z' });

      await emitChange('eventos');
      expect(screen.queryByLabelText('Abrir evento')).toBeNull();
    });

    it('[US-12.1] sin conexión no confirma ni modifica el estado de preparación', async () => {
      mockNetwork = { isConnected: false, isInternetReachable: false };
      crearEventoDeIrene();
      await renderLoaded();

      await fireEvent.press(await screen.findByLabelText('Abrir evento'));

      expect(jest.mocked(showMessage)).toHaveBeenCalledWith(
        'Sin conexión',
        'Necesitas conexión para abrir el evento',
      );
      expect(jest.mocked(confirmAction)).not.toHaveBeenCalled();
      expect(jest.mocked(membresiaRemota.abrirEvento)).not.toHaveBeenCalled();
      expect(mockSyncEventos).not.toHaveBeenCalled();
      expect(
        temp.sqlite.prepare("SELECT abierto_at FROM eventos WHERE id = 'evento-irene'").get(),
      ).toEqual({ abierto_at: null });
    });

    it('sin evento activo no muestra QR', async () => {
      await renderLoaded();

      expect(screen.queryByText('QR para asistentes')).toBeNull();
      expect(screen.queryByText('Finalizar evento')).toBeNull();
      expect(screen.queryByLabelText('Editar aforo y plano del evento')).toBeNull();
    });

    it('permite al ADMIN organizador guardar el aforo offline desde Resumen', async () => {
      crearEventoDeIrene();
      await renderLoaded();
      await fireEvent.press(await screen.findByLabelText('Editar aforo y plano del evento'));
      await fireEvent.changeText(screen.getByLabelText('Aforo global'), '275');
      await fireEvent.press(screen.getByLabelText('Guardar cambios del evento'));

      await waitFor(() => expect(mockRequestSync).toHaveBeenCalled());
      expect(
        temp.sqlite.prepare("SELECT aforo_global, sync_status FROM eventos WHERE id = 'evento-irene'").get(),
      ).toEqual({ aforo_global: 275, sync_status: 'pending' });
      await waitFor(() => expect(screen.queryByLabelText('Guardar cambios del evento')).toBeNull());
      await emitChange('eventos');
      expect(await screen.findByText('2 / 275 miembros')).toBeOnTheScreen();
    });

    it('lista los miembros con su rol y cambia el rol de uno', async () => {
      crearEventoDeIrene();
      await renderLoaded();

      expect(await screen.findByText('Nora Sánchez')).toBeOnTheScreen();
      expect(jest.mocked(membresiaRemota.listarMiembros)).toHaveBeenCalledWith('evento-irene');
      expect(await screen.findByText('2 / 500 miembros')).toBeOnTheScreen();

      const [vipDeNora] = screen.getAllByRole('radio', { name: 'VIP' });
      await fireEvent.press(vipDeNora);

      await waitFor(() =>
        expect(jest.mocked(membresiaRemota.cambiarRol)).toHaveBeenCalledWith('evento-irene', 'nora', 'VIP'),
      );
      await waitFor(() => expect(screen.getAllByRole('radio', { name: 'VIP' })[0]).toBeChecked());
    });

    it('sin red, la lista muestra "Necesitas conexión para gestionar miembros"', async () => {
      mockNetwork = { isConnected: false, isInternetReachable: false };
      crearEventoDeIrene();
      await cacheActiveMemberCount(temp.database, 'evento-irene', 3);
      await renderLoaded();

      expect(await screen.findByText('Necesitas conexión para gestionar miembros')).toBeOnTheScreen();
      expect(screen.getByText('3 / 500 miembros')).toBeOnTheScreen();
      expect(jest.mocked(membresiaRemota.listarMiembros)).not.toHaveBeenCalled();
    });

    it('refresca el recuento local de miembros después de una sincronización', async () => {
      crearEventoDeIrene();
      const listarMiembros = jest.mocked(membresiaRemota.listarMiembros);
      listarMiembros
        .mockResolvedValueOnce([
          { userId: 'nora', nombre: 'Nora Sánchez', rol: 'ATTENDEE' },
          { userId: 'hugo', nombre: 'Hugo Prieto', rol: 'STAFF' },
        ])
        .mockResolvedValueOnce([
          { userId: 'nora', nombre: 'Nora Sánchez', rol: 'ATTENDEE' },
          { userId: 'hugo', nombre: 'Hugo Prieto', rol: 'STAFF' },
          { userId: 'luis', nombre: 'Luis Martín', rol: 'VIP' },
        ]);
      const view = await render(<OrganizerDashboardScreen />);
      expect(await screen.findByText('2 / 500 miembros')).toBeOnTheScreen();

      mockLastSyncedAt = new Date(2026, 11, 3, 10, 0);
      await view.rerender(<OrganizerDashboardScreen />);

      expect(await screen.findByText('3 / 500 miembros')).toBeOnTheScreen();
      expect(listarMiembros).toHaveBeenCalledTimes(2);
    });

    it('muestra en español el permiso de galería denegado al editar el plano', async () => {
      crearEventoDeIrene();
      mockRequestMediaLibraryPermissionsAsync.mockResolvedValueOnce({ granted: false });
      await renderLoaded();

      await fireEvent.press(await screen.findByLabelText('Editar aforo y plano del evento'));
      await fireEvent.press(screen.getByLabelText('Seleccionar plano nuevo'));

      expect(await screen.findByText(
        'Se necesita permiso para acceder a la galería y seleccionar el plano del recinto.',
      )).toBeOnTheScreen();
      expect(mockLaunchImageLibraryAsync).not.toHaveBeenCalled();
    });

    it('"Finalizar evento" pide "Sí, estoy seguro", finaliza y deja al ADMIN sin evento activo', async () => {
      crearEventoDeIrene();
      await renderLoaded();

      await fireEvent.press(await screen.findByText('Finalizar evento'));

      expect(jest.mocked(confirmAction)).toHaveBeenCalledWith(
        'Finalizar evento',
        expect.any(String),
        'Sí, estoy seguro',
        expect.any(Function),
      );
      await waitFor(() =>
        expect(jest.mocked(membresiaRemota.finalizarEvento)).toHaveBeenCalledWith('evento-irene'),
      );
      await waitFor(() =>
        expect(
          temp.sqlite.prepare("SELECT finalizado_at FROM eventos WHERE id = 'evento-irene'").get(),
        ).toEqual({ finalizado_at: expect.any(String) }),
      );
      expect(mockRequestSync).toHaveBeenCalled();

      await emitChange('eventos');
      await waitFor(() => expect(screen.queryByText('QR para asistentes')).toBeNull());
    });

    it('sin red, finalizar avisa y no cambia nada', async () => {
      mockNetwork = { isConnected: false, isInternetReachable: false };
      crearEventoDeIrene();
      await renderLoaded();

      await fireEvent.press(await screen.findByText('Finalizar evento'));

      expect(jest.mocked(showMessage)).toHaveBeenCalledWith(
        'Sin conexión',
        'Necesitas conexión para finalizar el evento',
      );
      expect(jest.mocked(confirmAction)).not.toHaveBeenCalled();
      expect(jest.mocked(membresiaRemota.finalizarEvento)).not.toHaveBeenCalled();
    });

    it('el STAFF ve el Resumen sin QR, sin miembros, sin finalizar ni crear', async () => {
      mockPerfil = STAFF;
      crearEventoDeIrene();
      await renderLoaded();

      await waitFor(() => expect(screen.getByText('Feria Irene')).toBeOnTheScreen());
      expect(screen.queryByText('QR para asistentes')).toBeNull();
      expect(screen.queryByText('Miembros')).toBeNull();
      expect(screen.queryByText('Finalizar evento')).toBeNull();
      expect(screen.queryByLabelText('Editar aforo y plano del evento')).toBeNull();
      expect(screen.queryByLabelText('Abrir evento')).toBeNull();
      expect(screen.queryByText('+ Crear Nuevo Evento')).toBeNull();
    });

    it('[US-15.1] el STAFF del evento ve el acceso a «Mi pulsera»; el ADMIN organizador, no', async () => {
      crearEventoDeIrene();
      mockPerfil = STAFF;
      const { unmount } = await render(<OrganizerDashboardScreen />);
      expect(await screen.findByText('Acceso a Mi pulsera')).toBeOnTheScreen();
      await unmount();

      mockPerfil = ADMIN;
      await renderLoaded();
      expect(screen.queryByText('Acceso a Mi pulsera')).toBeNull();
    });

    it('[US-12.7] el ADMIN organizador y el STAFF del evento abren los premios de salida', async () => {
      crearEventoDeIrene();
      for (const perfil of [ADMIN, STAFF]) {
        mockPerfil = perfil;
        const { unmount } = await render(<OrganizerDashboardScreen />);
        fireEvent.press(await screen.findByLabelText('Configurar los premios de salida'));
        expect(await screen.findByText('Editor de premios')).toBeOnTheScreen();
        await unmount();
      }
    });

    /** Dos stands de Feria Irene con su media bajada del servidor y la hora de la bajada. */
    const crearRankingDeIrene = () =>
      temp.sqlite.exec(`
        INSERT INTO stands (id, name, map_x, map_y, evento_id) VALUES
          ('s-cafe', 'Café', 10, 10, 'evento-irene'),
          ('s-robotica', 'Robótica', 20, 20, 'evento-irene');
        INSERT INTO ranking_cache (evento_id, stand_id, score, rating_count, average, stamp_count) VALUES
          ('evento-irene', 's-cafe', 3.2, 1, 3, 4),
          ('evento-irene', 's-robotica', 4.3, 10, 4.5, 12);
        INSERT INTO local_sync_state (scope, last_synced_at)
          VALUES ('gamification_ranking:evento-irene', '${new Date(2026, 11, 5, 10, 5).toISOString()}');
      `);

    it('[US-14b.6] el ADMIN organizador y el STAFF ven el ranking con posición, media y valoraciones', async () => {
      crearEventoDeIrene();
      crearRankingDeIrene();
      for (const perfil of [ADMIN, STAFF]) {
        mockPerfil = perfil;
        const { unmount } = await render(<OrganizerDashboardScreen />);

        expect(
          await screen.findByLabelText('Posición 1, Robótica, media 4,5 de 5, 10 valoraciones'),
        ).toBeOnTheScreen();
        expect(screen.getByLabelText('Posición 2, Café, media 3,0 de 5, 1 valoración')).toBeOnTheScreen();
        expect(screen.getByText('4,5')).toBeOnTheScreen();
        expect(screen.getByText('1 valoración')).toBeOnTheScreen();
        // El ADMIN la ve también en «Valoración del evento», que usa la misma hora.
        expect(screen.getAllByText('Actualizado a las 10:05')).toHaveLength(perfil === ADMIN ? 2 : 1);
        // Ya no se muestran los sellos de la tabla antigua en cada fila.
        expect(screen.queryByText(/\d+ sellos$/)).toBeNull();
        await unmount();
      }
    });

    it('[US-14b.6] sin evento activo el ranking dice «No hay un evento activo»', async () => {
      // Sin `crearEventoDeIrene`: el ADMIN no tiene evento activo en local.
      await renderLoaded();

      expect(screen.getByText('No hay un evento activo')).toBeOnTheScreen();
      expect(screen.queryByText('Los estands aparecerán aquí cuando estén registrados.')).toBeNull();
      expect(screen.queryByText('Valoración del evento')).toBeNull();
    });

    it('[US-14b.6] con evento activo y sin stands mantiene «Los estands aparecerán aquí…»', async () => {
      temp.sqlite.exec(`
        INSERT INTO eventos (
          id, titulo, fecha_inicio, fecha_fin, ubicacion, codigo, codigo_staff, organizador_id,
          aforo_global, updated_at, sync_status
        ) VALUES (
          'evento-vacio', 'Feria vacía', '2026-12-01T10:00:00.000Z', '2026-12-01T12:00:00.000Z',
          'Sala', 'VAC234', 'VAC789', 'admin-1', 100, '2026-11-30T10:00:00.000Z', 'synced'
        );
      `);
      await renderLoaded();

      expect(await screen.findByText('Los estands aparecerán aquí cuando estén registrados.')).toBeOnTheScreen();
      expect(screen.queryByText('No hay un evento activo')).toBeNull();
    });

    it('[US-14b.6] sin ranking bajado muestra «Sin sincronizar»', async () => {
      // La cabecera sí se ha sincronizado: el «Sin sincronizar» que queda es el del ranking.
      mockLastSyncedAt = new Date(2026, 11, 5, 9, 0);
      crearEventoDeIrene();
      await renderLoaded();

      // El del ranking y el de «Valoración del evento».
      expect(await screen.findAllByText('Sin sincronizar')).toHaveLength(2);
    });

    /** Valoraciones del evento bajadas por el organizador (`synced = 1`). */
    const insertarValoracionEvento = (id: string, stars: number, comment: string | null, createdAt: string) =>
      temp.sqlite
        .prepare(
          `INSERT INTO event_ratings (id, evento_id, user_id, stars, comment, created_at, synced)
           VALUES (?, 'evento-irene', ?, ?, ?, ?, 1)`,
        )
        .run(id, `u-${id}`, stars, comment, createdAt);

    it('[US-14b.6] el ADMIN organizador ve la valoración del evento con media, número y comentarios', async () => {
      crearEventoDeIrene();
      crearRankingDeIrene();
      insertarValoracionEvento('er-1', 5, 'Muy bien organizado', '2026-12-05T10:00:00.000Z');
      insertarValoracionEvento('er-2', 4, null, '2026-12-05T11:00:00.000Z');
      insertarValoracionEvento('er-3', 4, 'Faltaban sillas', '2026-12-05T18:00:00.000Z');
      await renderLoaded();

      expect(await screen.findByText('Valoración del evento')).toBeOnTheScreen();
      expect(screen.getByLabelText('Media 4,3 de 5, 3 valoraciones')).toBeOnTheScreen();
      const comentarios = screen
        .getAllByText(/^(Muy bien organizado|Faltaban sillas)$/)
        .map((nodo) => nodo.props.children);
      expect(comentarios).toEqual(['Faltaban sillas', 'Muy bien organizado']);
      // Sin conexión se ven estos mismos datos con la hora de la última bajada.
      expect(screen.getAllByText('Actualizado a las 10:05')).toHaveLength(2);
    });

    it('[US-14b.6] sin valoraciones muestra «Aún no hay valoraciones» y se actualiza al bajar una', async () => {
      crearEventoDeIrene();
      await renderLoaded();

      expect(await screen.findByText('Aún no hay valoraciones')).toBeOnTheScreen();

      insertarValoracionEvento('er-1', 5, 'Genial', '2026-12-05T10:00:00.000Z');
      await emitChange('event_ratings');

      await waitFor(() => expect(screen.getByLabelText('Media 5,0 de 5, 1 valoración')).toBeOnTheScreen());
      expect(screen.queryByText('Aún no hay valoraciones')).toBeNull();
    });

    it('[US-14b.6] el STAFF no ve la valoración del evento', async () => {
      mockPerfil = STAFF;
      crearEventoDeIrene();
      insertarValoracionEvento('er-1', 5, 'Genial', '2026-12-05T10:00:00.000Z');
      await renderLoaded();

      await waitFor(() => expect(screen.getByText('Feria Irene')).toBeOnTheScreen());
      expect(screen.queryByText('Valoración del evento')).toBeNull();
      expect(screen.queryByText('Genial')).toBeNull();
    });

    it('[US-12.7] otro ADMIN no ve los premios de salida', async () => {
      crearEventoDeIrene();
      mockPerfil = { ...ADMIN, id: 'admin-2' };
      await renderLoaded();
      expect(screen.queryByLabelText('Configurar los premios de salida')).toBeNull();
    });
  });
});
