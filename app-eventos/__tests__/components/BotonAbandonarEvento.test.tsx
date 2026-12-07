import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import BotonAbandonarEvento from '../../src/components/BotonAbandonarEvento';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import { membresiaRemota } from '../../src/sync/supabaseMembresia';
import { confirmAction, showMessage } from '../../src/utils/dialogs';

const mockActualizarEvento = jest.fn();
const HUGO: PerfilActivo = {
  id: 'hugo',
  nombre: 'Hugo',
  email: 'h@t.com',
  rol: 'USER',
  evento: { id: 'e1', titulo: 'Feria Irene', rol: 'STAFF' },
};
let mockPerfil: PerfilActivo = HUGO;
let mockNetwork = { isConnected: true, isInternetReachable: true };
let mockConfirmar = true;

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => ({}) }));
jest.mock('expo-network', () => ({ useNetworkState: () => mockNetwork }));
jest.mock('../../src/providers/AuthProvider', () => ({
  useAuth: () => ({ perfil: mockPerfil, actualizarEvento: mockActualizarEvento }),
}));
jest.mock('../../src/providers/SyncProvider', () => ({ useSync: () => ({ requestSync: jest.fn() }) }));
jest.mock('../../src/lib/supabase', () => ({ ensureSession: jest.fn(async () => true) }));
jest.mock('../../src/database/eventQueries', () => ({ borrarCursorEventos: jest.fn() }));
const mockLiberar = jest.fn(async (_userId: string, _eventoId: string, _ahora: string) => 1);
jest.mock('../../src/database/PulseraRepository', () => ({
  PulseraRepository: jest.fn().mockImplementation(() => ({ liberarPulserasPropias: mockLiberar })),
}));
jest.mock('../../src/sync/supabaseMembresia', () => ({
  membresiaRemota: { abandonar: jest.fn(async () => undefined) },
}));
// "Sí, estoy seguro" o "Cancelar", según `mockConfirmar`.
jest.mock('../../src/utils/dialogs', () => ({
  showMessage: jest.fn(),
  confirmAction: jest.fn((_t: string, _m: string, _l: string, onConfirm: () => void) => {
    if (mockConfirmar) onConfirm();
  }),
}));

const mockedAbandonar = jest.mocked(membresiaRemota.abandonar);
const pulsar = () => fireEvent.press(screen.getByRole('button', { name: 'Abandonar evento' }));

describe('[US-09b.4] abandonar el evento', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPerfil = HUGO;
    mockNetwork = { isConnected: true, isInternetReachable: true };
    mockConfirmar = true;
  });

  it('pide confirmación con "Sí, estoy seguro"; al confirmar sale y queda sin evento', async () => {
    await render(<BotonAbandonarEvento />);
    await pulsar();

    expect(jest.mocked(confirmAction)).toHaveBeenCalledWith(
      'Abandonar evento',
      expect.stringContaining('Feria Irene'),
      'Sí, estoy seguro',
      expect.any(Function),
    );
    await waitFor(() => expect(mockActualizarEvento).toHaveBeenCalledWith(null));
    expect(mockedAbandonar).toHaveBeenCalledTimes(1);
  });

  it('[US-15.3] tras salir libera la pulsera propia del evento en el móvil', async () => {
    await render(<BotonAbandonarEvento />);
    await pulsar();

    await waitFor(() => expect(mockActualizarEvento).toHaveBeenCalledWith(null));
    expect(mockLiberar).toHaveBeenCalledWith('hugo', 'e1', expect.any(String));
  });

  it('[US-15.3] si Supabase falla no se libera la pulsera', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockedAbandonar.mockRejectedValueOnce(new Error('Network request failed'));
    await render(<BotonAbandonarEvento />);
    await pulsar();

    await waitFor(() => expect(jest.mocked(showMessage)).toHaveBeenCalled());
    expect(mockLiberar).not.toHaveBeenCalled();
  });

  it('"Cancelar" no cambia nada', async () => {
    mockConfirmar = false;
    await render(<BotonAbandonarEvento />);
    await pulsar();

    expect(jest.mocked(confirmAction)).toHaveBeenCalled();
    expect(mockedAbandonar).not.toHaveBeenCalled();
    expect(mockActualizarEvento).not.toHaveBeenCalled();
  });

  it('sin red avisa "Necesitas conexión para abandonar el evento" y no cambia nada', async () => {
    mockNetwork = { isConnected: false, isInternetReachable: false };
    await render(<BotonAbandonarEvento />);
    await pulsar();

    expect(jest.mocked(showMessage)).toHaveBeenCalledWith(
      'Sin conexión',
      'Necesitas conexión para abandonar el evento',
    );
    expect(jest.mocked(confirmAction)).not.toHaveBeenCalled();
    expect(mockedAbandonar).not.toHaveBeenCalled();
  });

  it('si Supabase falla avisa y el perfil conserva el evento', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockedAbandonar.mockRejectedValueOnce(new Error('Network request failed'));
    await render(<BotonAbandonarEvento />);
    await pulsar();

    await waitFor(() =>
      expect(jest.mocked(showMessage)).toHaveBeenCalledWith(
        'Abandonar evento',
        'No se pudo completar la operación. Inténtalo de nuevo.',
      ),
    );
    expect(mockActualizarEvento).not.toHaveBeenCalled();
  });

  it('un ADMIN (sin evento como miembro) no ve el botón', async () => {
    mockPerfil = { ...HUGO, rol: 'ADMIN', evento: null };
    await render(<BotonAbandonarEvento />);

    expect(screen.queryByRole('button', { name: 'Abandonar evento' })).toBeNull();
  });
});
