import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Pressable, Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SyncProvider, useSync } from '../../src/providers/SyncProvider';
import { syncEventos } from '../../src/sync/eventosSync';
import { syncLeadsPendientes } from '../../src/sync/leadsSync';
import { syncPulserasPendientes } from '../../src/sync/pulserasSync';
import { syncMapAndOccupancy } from '../../src/domain/map/syncMapAndOccupancy';
import { syncEtiquetasEstandPendientes } from '../../src/sync/etiquetasEstandSync';

let mockNetwork = { isConnected: true, isInternetReachable: true };
let mockEstado: 'con-sesion' | 'sin-sesion' = 'con-sesion';
let mockPerfil: { id: string; rol: 'USER' | 'ADMIN'; evento: { id: string } | null } | null = null;

// Como el contexto real, devuelve siempre la misma base (si cambiara, re-sincronizaría en bucle).
const mockDb = { name: 'db-de-prueba' };
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-network', () => ({ useNetworkState: () => mockNetwork }));
jest.mock('../../src/sync/eventosSync', () => ({ syncEventos: jest.fn() }));
jest.mock('../../src/sync/pulserasSync', () => ({ syncPulserasPendientes: jest.fn(async () => null) }));
jest.mock('../../src/sync/leadsSync', () => ({ syncLeadsPendientes: jest.fn(async () => null) }));
jest.mock('../../src/sync/etiquetasEstandSync', () => ({
  syncEtiquetasEstandPendientes: jest.fn(async () => null),
}));
jest.mock('../../src/domain/map/syncMapAndOccupancy', () => ({
  syncMapAndOccupancy: jest.fn(async () => undefined),
}));
jest.mock('../../src/database/MapRepository', () => ({
  MapRepository: jest.fn(() => ({})),
}));
jest.mock('../../src/sync/supabaseMapDataSource', () => ({
  SupabaseMapDataSource: jest.fn(() => ({})),
}));
jest.mock('../../src/database/eventQueries', () => ({
  getEventos: jest.fn(async () => []),
}));
jest.mock('../../src/lib/supabase', () => ({
  ensureSession: jest.fn(async () => true),
}));
jest.mock('../../src/providers/AuthProvider', () => ({
  useAuth: () => ({ estado: mockEstado, perfil: mockPerfil }),
}));

const mockedSync = jest.mocked(syncEventos);
const mockedPulseras = jest.mocked(syncPulserasPendientes);
const mockedLeads = jest.mocked(syncLeadsPendientes);
const mockedMapSync = jest.mocked(syncMapAndOccupancy);
const mockedEtiquetas = jest.mocked(syncEtiquetasEstandPendientes);

function Consumer() {
  const { requestSync, lastSyncedAt, conflictoEventoActivo } = useSync();
  return (
    <Pressable onPress={requestSync}>
      <Text>{lastSyncedAt ? 'sincronizado' : 'sin sincronizar'}</Text>
      {conflictoEventoActivo ? <Text>evento activo en el servidor</Text> : null}
    </Pressable>
  );
}

const tree = () => (
  <SyncProvider>
    <Consumer />
  </SyncProvider>
);

describe('[US-07.1] [US-07.3] disparadores de la sincronización (SyncProvider)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNetwork = { isConnected: true, isInternetReachable: true };
    mockEstado = 'con-sesion';
    mockPerfil = null;
    mockedSync.mockResolvedValue({ conflictoEventoActivo: false });
  });

  it('[US-08.2] sin sesión no sincroniza; al iniciar sesión sincroniza', async () => {
    mockEstado = 'sin-sesion';
    const view = await render(tree());
    expect(mockedSync).not.toHaveBeenCalled();

    mockEstado = 'con-sesion';
    await view.rerender(tree());

    await waitFor(() => expect(mockedSync).toHaveBeenCalledTimes(1));
  });

  it('[US-07.1] sincroniza al montar y guarda la hora de la última sincronización', async () => {
    await render(tree());

    expect(mockedSync).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByText('sincronizado')).toBeOnTheScreen());
  });

  it('[US-07.1] requestSync lanza otra sincronización', async () => {
    await render(tree());
    await fireEvent.press(screen.getByText(/sincronizado/));

    expect(mockedSync).toHaveBeenCalledTimes(2);
  });

  it('[US-07.3] un fallo de sincronización no rompe la app ni marca como sincronizado', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockedSync.mockRejectedValue(new Error('Network request failed'));

    await render(tree());

    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(screen.getByText('sin sincronizar')).toBeOnTheScreen();
    warn.mockRestore();
  });

  it('[US-07.1] al recuperar la conexión vuelve a sincronizar', async () => {
    mockNetwork = { isConnected: false, isInternetReachable: false };
    const view = await render(tree());
    expect(mockedSync).toHaveBeenCalledTimes(1);

    mockNetwork = { isConnected: true, isInternetReachable: true };
    await view.rerender(tree());

    await waitFor(() => expect(mockedSync).toHaveBeenCalledTimes(2));
  });

  it('[US-07.1] seguir conectado no dispara sincronizaciones extra', async () => {
    const view = await render(tree());
    await view.rerender(tree());

    expect(mockedSync).toHaveBeenCalledTimes(1);
  });

  it('[US-07.1] useSync fuera del proveedor lanza un error claro', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(render(<Consumer />)).rejects.toThrow('useSync debe usarse dentro de SyncProvider.');
  });

  it('[US-09b.1] expone el conflicto de evento activo de la última sincronización', async () => {
    mockedSync.mockResolvedValue({ conflictoEventoActivo: true });
    await render(tree());
    expect(await screen.findByText('evento activo en el servidor')).toBeOnTheScreen();

    mockedSync.mockResolvedValue({ conflictoEventoActivo: false });
    await fireEvent.press(screen.getByText('sincronizado'));
    await waitFor(() => expect(screen.queryByText('evento activo en el servidor')).toBeNull());
  });

  it('[Spec 15] sincroniza pulseras y contactos al montar y al recuperar la conexión', async () => {
    mockPerfil = { id: 'usuario-1', rol: 'USER', evento: { id: 'evento-1' } };
    mockNetwork = { isConnected: false, isInternetReachable: false };
    const view = await render(tree());

    const perfilSync = { id: 'usuario-1', rol: 'USER' as const, eventoId: 'evento-1' };
    expect(mockedPulseras).toHaveBeenCalledTimes(1);
    expect(mockedPulseras).toHaveBeenCalledWith(expect.anything(), perfilSync);
    expect(mockedLeads).toHaveBeenCalledWith(expect.anything(), perfilSync);

    mockNetwork = { isConnected: true, isInternetReachable: true };
    await view.rerender(tree());

    await waitFor(() => expect(mockedPulseras).toHaveBeenCalledTimes(2));
    expect(mockedLeads).toHaveBeenCalledTimes(2);
  });

  it('[Spec 15] sin perfil no sincroniza pulseras ni contactos', async () => {
    await render(tree());

    expect(mockedSync).toHaveBeenCalledTimes(1);
    expect(mockedPulseras).not.toHaveBeenCalled();
    expect(mockedLeads).not.toHaveBeenCalled();
  });

  it('tras autenticar un miembro descarga su mapa aunque quede push local pendiente', async () => {
    mockPerfil = { id: 'usuario-1', rol: 'USER', evento: { id: 'evento-1' } };

    await render(tree());

    await waitFor(() => expect(mockedMapSync).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      true,
      undefined,
      'evento-1',
      { userId: 'usuario-1', esOrganizador: false },
    ));
  });

  it('[Spec 16] sube las pegatinas de los estands tras el mapa y baja las pulseras después', async () => {
    mockPerfil = { id: 'usuario-1', rol: 'USER', evento: { id: 'evento-1' } };
    const orden: string[] = [];
    mockedMapSync.mockImplementationOnce(async () => {
      orden.push('mapa');
      return { snapshot: { stands: [], zones: [], last_synced_at: null }, source: 'remote', is_real_time: false } as Awaited<
        ReturnType<typeof syncMapAndOccupancy>
      >;
    });
    mockedEtiquetas.mockImplementationOnce(async () => {
      orden.push('etiquetas');
      return null;
    });
    mockedPulseras.mockImplementationOnce(async () => {
      orden.push('pulseras');
      return null;
    });

    await render(tree());

    await waitFor(() => expect(orden).toEqual(['mapa', 'etiquetas', 'pulseras']));
    expect(mockedEtiquetas).toHaveBeenCalledWith(expect.anything(), 'evento-1');
  });

  it('[Spec 15] un fallo de pulseras o contactos no rompe la app', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockPerfil = { id: 'usuario-1', rol: 'USER', evento: { id: 'evento-1' } };
    mockedPulseras.mockRejectedValueOnce(new Error('Network request failed'));
    mockedLeads.mockRejectedValueOnce(new Error('Network request failed'));

    await render(tree());

    await waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('sincronizado')).toBeOnTheScreen();
    warn.mockRestore();
  });
});
