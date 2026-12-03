import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import UnirseEventoScreen from '../../src/screens/UnirseEventoScreen';
import { borrarCursorEventos } from '../../src/database/eventQueries';
import type { ResultadoUnion } from '../../src/domain/eventos/membresia';
import { ensureSession } from '../../src/lib/supabase';
import { membresiaRemota } from '../../src/sync/supabaseMembresia';
import { showMessage } from '../../src/utils/dialogs';
import {
  findContrastIssues,
  findUnlabeledInteractive,
  formatContrastIssues,
  type HostNode,
} from '../helpers/accessibilityAudit';

const mockActualizarEvento = jest.fn();
const mockRequestSync = jest.fn();
const mockPush = jest.fn();
const mockLogout = jest.fn();
let mockNetwork = { isConnected: true, isInternetReachable: true };

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => ({}) }));
jest.mock('expo-network', () => ({ useNetworkState: () => mockNetwork }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('../../src/providers/AuthProvider', () => ({
  useAuth: () => ({
    perfil: { id: 'nora', nombre: 'Nora', email: 'n@t.com', rol: 'USER', evento: null },
    actualizarEvento: mockActualizarEvento,
    logout: mockLogout,
  }),
}));
jest.mock('../../src/providers/SyncProvider', () => ({ useSync: () => ({ requestSync: mockRequestSync }) }));
jest.mock('../../src/lib/supabase', () => ({ ensureSession: jest.fn(async () => true) }));
jest.mock('../../src/database/eventQueries', () => ({ borrarCursorEventos: jest.fn(async () => undefined) }));
jest.mock('../../src/sync/supabaseMembresia', () => ({ membresiaRemota: { unirse: jest.fn() } }));
jest.mock('../../src/utils/dialogs', () => ({ showMessage: jest.fn() }));

const mockedUnirse = jest.mocked(membresiaRemota.unirse);
const TITULO = 'Presentación Your Way';

async function escribirYUnirse(codigo: string) {
  await fireEvent.changeText(screen.getByLabelText('Código del evento, 6 letras o números'), codigo);
  await fireEvent.press(screen.getByRole('button', { name: 'Unirse' }));
}

describe('[US-09b.2] unirse a un evento con código', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNetwork = { isConnected: true, isInternetReachable: true };
    jest.mocked(ensureSession).mockResolvedValue(true);
  });

  it('[US-06.3] pasa la auditoría de etiquetas y contraste, también con un error visible', async () => {
    await render(<UnirseEventoScreen />);
    const auditar = () => {
      const raiz = screen.container as unknown as HostNode;
      return { sinEtiqueta: findUnlabeledInteractive(raiz), contraste: formatContrastIssues(findContrastIssues(raiz)) };
    };
    expect(auditar()).toEqual({ sinEtiqueta: [], contraste: [] });

    await escribirYUnirse('AB');
    await screen.findByText('El código tiene 6 letras o números');
    expect(auditar()).toEqual({ sinEtiqueta: [], contraste: [] });
  });

  it('muestra el título "Unirse a un evento", el campo, "Escanear QR" y "Cerrar sesión"', async () => {
    await render(<UnirseEventoScreen />);

    expect(screen.getByRole('header', { name: 'Unirse a un evento' })).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Escanear QR' }));
    expect(mockPush).toHaveBeenCalledWith('/unirse-qr');
    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(mockLogout).toHaveBeenCalled();
  });

  it('con el código de staff se une como staff, guarda el evento y vuelve a bajar los eventos', async () => {
    mockedUnirse.mockResolvedValue({ resultado: 'unido', eventoId: 'e1', titulo: TITULO, rol: 'STAFF' });
    await render(<UnirseEventoScreen />);

    await escribirYUnirse('ywstaf');

    await waitFor(() =>
      expect(jest.mocked(showMessage)).toHaveBeenCalledWith(
        'Unirse a un evento',
        'Te has unido a «Presentación Your Way» como staff',
      ),
    );
    expect(mockedUnirse).toHaveBeenCalledWith('YWSTAF');
    expect(mockActualizarEvento).toHaveBeenCalledWith({ id: 'e1', titulo: TITULO, rol: 'STAFF' });
    expect(jest.mocked(borrarCursorEventos)).toHaveBeenCalled();
    expect(mockRequestSync).toHaveBeenCalled();
  });

  it('" ywdemo " siendo ya miembro: "Ya eres miembro de «…»" y no cambia el rol', async () => {
    mockedUnirse.mockResolvedValue({ resultado: 'ya_miembro', eventoId: 'e1', titulo: TITULO, rol: 'ATTENDEE' });
    await render(<UnirseEventoScreen />);

    await escribirYUnirse(' ywdemo ');

    await waitFor(() =>
      expect(jest.mocked(showMessage)).toHaveBeenCalledWith(
        'Unirse a un evento',
        'Ya eres miembro de «Presentación Your Way»',
      ),
    );
    expect(mockedUnirse).toHaveBeenCalledWith('YWDEMO');
    expect(mockActualizarEvento).toHaveBeenCalledWith({ id: 'e1', titulo: TITULO, rol: 'ATTENDEE' });
  });

  it.each<[ResultadoUnion['resultado'], string]>([
    ['en_otro_evento', 'Ya perteneces a otro evento. Abandónalo para unirte a este'],
    ['es_admin', 'Los administradores no se unen a eventos'],
    ['finalizado', 'Este evento ha finalizado'],
    ['no_existe', 'No existe ningún evento con ese código'],
    ['en_preparacion', 'El evento aún se está preparando'],
  ])('con "%s" muestra el mensaje y no cambia el perfil', async (resultado, mensaje) => {
    mockedUnirse.mockResolvedValue({ resultado } as ResultadoUnion);
    await render(<UnirseEventoScreen />);

    await escribirYUnirse('ABC234');

    expect(await screen.findByText(mensaje)).toBeOnTheScreen();
    expect(mockActualizarEvento).not.toHaveBeenCalled();
    expect(mockRequestSync).not.toHaveBeenCalled();
  });

  it('muestra el rechazo de aforo completo devuelto por la RPC', async () => {
    mockedUnirse.mockResolvedValue({
      resultado: 'aforo_completo',
      codigo: 'EVENTO_AFORO_COMPLETO',
    });
    await render(<UnirseEventoScreen />);

    await escribirYUnirse('ABC234');

    expect(
      await screen.findByText('Este evento ha alcanzado su aforo máximo y no admite nuevas incorporaciones'),
    ).toBeOnTheScreen();
    expect(mockActualizarEvento).not.toHaveBeenCalled();
    expect(mockRequestSync).not.toHaveBeenCalled();
  });

  it('un código con formato inválido avisa y no llama a Supabase', async () => {
    await render(<UnirseEventoScreen />);

    await escribirYUnirse('AB-12');

    expect(await screen.findByText('El código tiene 6 letras o números')).toBeOnTheScreen();
    expect(mockedUnirse).not.toHaveBeenCalled();
  });

  it('sin red avisa y no llama a Supabase', async () => {
    mockNetwork = { isConnected: false, isInternetReachable: false };
    await render(<UnirseEventoScreen />);

    await escribirYUnirse('ABC234');

    expect(await screen.findByText('Necesitas conexión para unirte a un evento')).toBeOnTheScreen();
    expect(mockedUnirse).not.toHaveBeenCalled();
  });

  it('sin sesión avisa y no llama a la RPC', async () => {
    jest.mocked(ensureSession).mockResolvedValue(false);
    await render(<UnirseEventoScreen />);

    await escribirYUnirse('ABC234');

    expect(await screen.findByText('Tu sesión ha caducado')).toBeOnTheScreen();
    expect(mockedUnirse).not.toHaveBeenCalled();
  });

  it('si la llamada falla muestra un error y no cambia el perfil', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockedUnirse.mockRejectedValue(new Error('Network request failed'));
    await render(<UnirseEventoScreen />);

    await escribirYUnirse('ABC234');

    expect(await screen.findByText('No se pudo completar la operación. Inténtalo de nuevo.')).toBeOnTheScreen();
    expect(mockActualizarEvento).not.toHaveBeenCalled();
  });

  it('pulsar "Unirse" varias veces mientras se une produce una sola llamada', async () => {
    let responder: (valor: ResultadoUnion) => void = () => undefined;
    mockedUnirse.mockReturnValue(new Promise((resolve) => (responder = resolve)));
    await render(<UnirseEventoScreen />);

    await escribirYUnirse('ABC234');
    await fireEvent.press(screen.getByRole('button', { name: 'Unirse' }));
    await fireEvent(screen.getByLabelText('Código del evento, 6 letras o números'), 'submitEditing');
    responder({ resultado: 'unido', eventoId: 'e1', titulo: TITULO, rol: 'ATTENDEE' });

    await waitFor(() => expect(mockActualizarEvento).toHaveBeenCalledTimes(1));
    expect(mockedUnirse).toHaveBeenCalledTimes(1);
  });
});
