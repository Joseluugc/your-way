import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { BarcodeScanningResult, PermissionResponse } from 'expo-camera';
import EscanearQrEventoScreen from '../../src/screens/EscanearQrEventoScreen';
import type { ResultadoUnion } from '../../src/domain/eventos/membresia';
import { membresiaRemota } from '../../src/sync/supabaseMembresia';
import { showMessage } from '../../src/utils/dialogs';
import {
  findContrastIssues,
  findUnlabeledInteractive,
  formatContrastIssues,
  type HostNode,
} from '../helpers/accessibilityAudit';

type Lector = ((resultado: BarcodeScanningResult) => void) | undefined;

const mockBack = jest.fn();
const mockPedirPermiso = jest.fn(async () => mockPermiso as PermissionResponse);
const mockActualizarEvento = jest.fn();
let mockPermiso: Partial<PermissionResponse> | null = { granted: true, canAskAgain: true };
// Último `onBarcodeScanned` que la pantalla pasó a la cámara (undefined = no escanea).
let mockLector: Lector;

jest.mock('expo-camera', () => ({
  useCameraPermissions: () => [mockPermiso, mockPedirPermiso],
  CameraView: (props: { onBarcodeScanned?: Lector }) => {
    mockLector = props.onBarcodeScanned;
    return null;
  },
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: mockBack }) }));
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => ({}) }));
jest.mock('expo-network', () => ({
  useNetworkState: () => ({ isConnected: true, isInternetReachable: true }),
}));
jest.mock('../../src/providers/AuthProvider', () => ({
  useAuth: () => ({ actualizarEvento: mockActualizarEvento }),
}));
jest.mock('../../src/providers/SyncProvider', () => ({ useSync: () => ({ requestSync: jest.fn() }) }));
jest.mock('../../src/lib/supabase', () => ({ ensureSession: jest.fn(async () => true) }));
jest.mock('../../src/database/eventQueries', () => ({ borrarCursorEventos: jest.fn(async () => undefined) }));
jest.mock('../../src/sync/supabaseMembresia', () => ({ membresiaRemota: { unirse: jest.fn() } }));
jest.mock('../../src/utils/dialogs', () => ({ showMessage: jest.fn() }));

const mockedUnirse = jest.mocked(membresiaRemota.unirse);
const TITULO = 'Feria Irene';
const qr = (data: string) => ({ data, type: 'qr' }) as BarcodeScanningResult;

/** La cámara notifica un QR leído. */
const leer = (data: string) =>
  act(async () => {
    mockLector?.(qr(data));
  });

describe('[US-09b.2] unirse escaneando el QR del evento', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPermiso = { granted: true, canAskAgain: true };
    mockLector = undefined;
  });

  it('el QR de asistentes une como asistente y guarda el evento', async () => {
    mockedUnirse.mockResolvedValue({ resultado: 'unido', eventoId: 'e1', titulo: TITULO, rol: 'ATTENDEE' });
    await render(<EscanearQrEventoScreen />);

    await leer('your-way://unirse?codigo=ABC234');

    await waitFor(() =>
      expect(jest.mocked(showMessage)).toHaveBeenCalledWith('Unirse a un evento', 'Te has unido a «Feria Irene»'),
    );
    expect(mockedUnirse).toHaveBeenCalledWith('ABC234');
    expect(mockActualizarEvento).toHaveBeenCalledWith({ id: 'e1', titulo: TITULO, rol: 'ATTENDEE' });
  });

  it('el QR de staff une como staff', async () => {
    mockedUnirse.mockResolvedValue({ resultado: 'unido', eventoId: 'e1', titulo: TITULO, rol: 'STAFF' });
    await render(<EscanearQrEventoScreen />);

    await leer('your-way://unirse?codigo=XYZ789');

    await waitFor(() =>
      expect(jest.mocked(showMessage)).toHaveBeenCalledWith(
        'Unirse a un evento',
        'Te has unido a «Feria Irene» como staff',
      ),
    );
  });

  it('un mismo QR detectado varias veces produce una sola llamada a la RPC', async () => {
    let responder: (valor: ResultadoUnion) => void = () => undefined;
    mockedUnirse.mockReturnValue(new Promise((resolve) => (responder = resolve)));
    await render(<EscanearQrEventoScreen />);

    // La cámara notifica tres veces antes de que la pantalla se vuelva a pintar.
    const lector = mockLector;
    await act(async () => {
      lector?.(qr('your-way://unirse?codigo=ABC234'));
      lector?.(qr('your-way://unirse?codigo=ABC234'));
      lector?.(qr('your-way://unirse?codigo=ABC234'));
    });
    expect(mockLector).toBeUndefined();
    await act(async () => responder({ resultado: 'unido', eventoId: 'e1', titulo: TITULO, rol: 'ATTENDEE' }));

    expect(mockedUnirse).toHaveBeenCalledTimes(1);
    expect(mockActualizarEvento).toHaveBeenCalledTimes(1);
  });

  it('un QR que no es de Your Way avisa y no llama a Supabase; se puede volver a escanear', async () => {
    await render(<EscanearQrEventoScreen />);

    await leer('https://example.com/?codigo=ABC234');

    expect(await screen.findByText('Este QR no es de un evento de Your Way')).toBeOnTheScreen();
    expect(mockedUnirse).not.toHaveBeenCalled();
    expect(mockLector).toBeUndefined();

    await fireEvent.press(screen.getByRole('button', { name: 'Volver a escanear' }));
    expect(mockLector).toBeDefined();
  });

  it('un QR de un evento finalizado muestra "Este evento ha finalizado"', async () => {
    mockedUnirse.mockResolvedValue({ resultado: 'finalizado' });
    await render(<EscanearQrEventoScreen />);

    await leer('your-way://unirse?codigo=ABC234');

    expect(await screen.findByText('Este evento ha finalizado')).toBeOnTheScreen();
    expect(mockActualizarEvento).not.toHaveBeenCalled();
  });

  it('un QR de asistentes de un evento en preparación muestra el mismo mensaje que el código', async () => {
    mockedUnirse.mockResolvedValue({ resultado: 'en_preparacion' });
    await render(<EscanearQrEventoScreen />);

    await leer('your-way://unirse?codigo=ABC234');

    expect(await screen.findByText('El evento aún se está preparando')).toBeOnTheScreen();
    expect(mockActualizarEvento).not.toHaveBeenCalled();
  });

  it('muestra el rechazo de aforo completo devuelto por la RPC', async () => {
    mockedUnirse.mockResolvedValue({
      resultado: 'aforo_completo',
      codigo: 'EVENTO_AFORO_COMPLETO',
    });
    await render(<EscanearQrEventoScreen />);

    await leer('your-way://unirse?codigo=ABC234');

    expect(
      await screen.findByText('Este evento ha alcanzado su aforo máximo y no admite nuevas incorporaciones'),
    ).toBeOnTheScreen();
    expect(mockActualizarEvento).not.toHaveBeenCalled();
  });

  it('sin permiso concedido lo pide una vez', async () => {
    mockPermiso = { granted: false, canAskAgain: true };
    await render(<EscanearQrEventoScreen />);

    expect(mockPedirPermiso).toHaveBeenCalledTimes(1);
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('si se deniega el permiso avisa y vuelve al campo de código', async () => {
    mockPermiso = { granted: false, canAskAgain: false };
    await render(<EscanearQrEventoScreen />);

    expect(jest.mocked(showMessage)).toHaveBeenCalledWith(
      'Escanear QR',
      'Sin permiso de cámara. Escribe el código del evento.',
    );
    expect(mockBack).toHaveBeenCalled();
    expect(mockLector).toBeUndefined();
  });

  it('"Escribir el código" vuelve al campo de código', async () => {
    await render(<EscanearQrEventoScreen />);

    await fireEvent.press(screen.getByRole('button', { name: 'Escribir el código' }));
    expect(mockBack).toHaveBeenCalled();
  });

  it('[US-06.3] pasa la auditoría de etiquetas y contraste, también con un error visible', async () => {
    await render(<EscanearQrEventoScreen />);
    const auditar = () => {
      const raiz = screen.container as unknown as HostNode;
      return { sinEtiqueta: findUnlabeledInteractive(raiz), contraste: formatContrastIssues(findContrastIssues(raiz)) };
    };
    expect(auditar()).toEqual({ sinEtiqueta: [], contraste: [] });

    await leer('otro-qr');
    await screen.findByText('Este QR no es de un evento de Your Way');
    expect(auditar()).toEqual({ sinEtiqueta: [], contraste: [] });
  });
});
