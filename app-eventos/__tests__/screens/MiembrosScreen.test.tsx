import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MiembrosScreen from '../../src/screens/MiembrosScreen';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import { cacheActiveMemberCount } from '../../src/database/eventMemberCountCache';
import { membresiaRemota } from '../../src/sync/supabaseMembresia';
import { createAppDatabase } from '../helpers/appDatabase';
import {
  findContrastIssues,
  findUnlabeledInteractive,
  formatContrastIssues,
  type HostNode,
} from '../helpers/accessibilityAudit';

/**
 * Pestaña «Miembros» del ADMIN organizador: SQLite de prueba real para su evento activo y la
 * membresía remota simulada.
 */
let mockDatabase: unknown = null;
let mockLastSyncedAt: Date | null = null;
const ADMIN: PerfilActivo = { id: 'admin-1', nombre: 'Irene', email: 'i@t.com', rol: 'ADMIN', evento: null };
let mockNetwork = { isConnected: true, isInternetReachable: true };

jest.mock('expo-sqlite', () => ({
  useSQLiteContext: () => mockDatabase,
  addDatabaseChangeListener: () => ({ remove: () => undefined }),
}));
jest.mock('../../src/providers/SyncProvider', () => ({
  useSync: () => ({ requestSync: jest.fn(), lastSyncedAt: mockLastSyncedAt }),
}));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: ADMIN }) }));
jest.mock('expo-network', () => ({ useNetworkState: () => mockNetwork }));
jest.mock('../../src/sync/supabaseMembresia', () => ({
  membresiaRemota: {
    listarMiembros: jest.fn(async () => [
      { userId: 'hugo', nombre: 'Hugo Prieto', rol: 'STAFF', email: 'hugo@yourway.demo' },
      { userId: 'nora', nombre: 'Nora Sánchez', rol: 'ATTENDEE', email: 'nora@yourway.demo' },
    ]),
    cambiarRol: jest.fn(async () => undefined),
  },
}));

describe('pestaña «Miembros» del ADMIN', () => {
  let temp: Awaited<ReturnType<typeof createAppDatabase>>;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockLastSyncedAt = null;
    mockNetwork = { isConnected: true, isInternetReachable: true };
    temp = await createAppDatabase();
    temp.sqlite.exec(`
      INSERT INTO eventos (
        id, titulo, fecha_inicio, fecha_fin, ubicacion, codigo, codigo_staff, organizador_id,
        aforo_global, updated_at, sync_status
      ) VALUES (
        'evento-irene', 'Feria Irene', '2026-12-01T10:00:00.000Z', '2026-12-01T12:00:00.000Z',
        'Sala', 'ABC234', 'XYZ789', 'admin-1', 500, '2026-11-30T10:00:00.000Z', 'synced'
      );
    `);
    mockDatabase = temp.database;
  });

  afterEach(() => {
    temp.cleanup();
  });

  it('sin evento activo invita a crear uno', async () => {
    temp.sqlite.exec("UPDATE eventos SET finalizado_at = '2026-12-02T00:00:00.000Z'");
    await render(<MiembrosScreen />);

    expect(await screen.findByText('Crea un evento desde el Resumen para ver a sus miembros.')).toBeOnTheScreen();
  });

  it('[US-09b.4] lista los miembros con su rol y cambia el rol de uno', async () => {
    await render(<MiembrosScreen />);

    expect(await screen.findByText('Nora Sánchez')).toBeOnTheScreen();
    expect(screen.getByText('Miembros de Feria Irene')).toBeOnTheScreen();
    expect(jest.mocked(membresiaRemota.listarMiembros)).toHaveBeenCalledWith('evento-irene');
    expect(await screen.findByText('2 / 500 miembros')).toBeOnTheScreen();

    const vipDeNora = screen.getAllByRole('radio', { name: 'VIP' })[1];
    await fireEvent.press(vipDeNora);

    await waitFor(() =>
      expect(jest.mocked(membresiaRemota.cambiarRol)).toHaveBeenCalledWith('evento-irene', 'nora', 'VIP'),
    );
    await waitFor(() => expect(screen.getAllByRole('radio', { name: 'VIP' })[1]).toBeChecked());
  });

  it('el buscador filtra por nombre o correo sin distinguir tildes', async () => {
    await render(<MiembrosScreen />);
    expect(await screen.findByText('Nora Sánchez')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Buscar miembro por nombre o correo'), 'sanchez');
    expect(screen.getByText('Nora Sánchez')).toBeOnTheScreen();
    expect(screen.queryByText('Hugo Prieto')).toBeNull();
    expect(screen.getByText('1 resultado')).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Buscar miembro por nombre o correo'), 'hugo@');
    expect(screen.getByText('Hugo Prieto')).toBeOnTheScreen();
    expect(screen.queryByText('Nora Sánchez')).toBeNull();

    await fireEvent.changeText(screen.getByLabelText('Buscar miembro por nombre o correo'), 'zzz');
    expect(screen.getByText('Ningún miembro coincide con la búsqueda.')).toBeOnTheScreen();

    const raiz = screen.container as unknown as HostNode;
    expect(findUnlabeledInteractive(raiz)).toEqual([]);
    expect(formatContrastIssues(findContrastIssues(raiz))).toEqual([]);
  });

  it('sin red muestra "Necesitas conexión para gestionar miembros" y el último recuento', async () => {
    mockNetwork = { isConnected: false, isInternetReachable: false };
    await cacheActiveMemberCount(temp.database, 'evento-irene', 3);
    await render(<MiembrosScreen />);

    expect(await screen.findByText('Necesitas conexión para gestionar miembros')).toBeOnTheScreen();
    expect(await screen.findByText('3 / 500 miembros')).toBeOnTheScreen();
    expect(jest.mocked(membresiaRemota.listarMiembros)).not.toHaveBeenCalled();
  });

  it('refresca el recuento de miembros después de una sincronización', async () => {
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
    const view = await render(<MiembrosScreen />);
    expect(await screen.findByText('2 / 500 miembros')).toBeOnTheScreen();

    mockLastSyncedAt = new Date(2026, 11, 3, 10, 0);
    await view.rerender(<MiembrosScreen />);

    expect(await screen.findByText('3 / 500 miembros')).toBeOnTheScreen();
    expect(listarMiembros).toHaveBeenCalledTimes(2);
  });
});
