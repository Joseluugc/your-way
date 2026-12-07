import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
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
const mockOpenURL = jest.fn<(url: string) => Promise<true>>();
jest.mock('expo-linking', () => ({ openURL: (url: string) => mockOpenURL(url) }));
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
// Spec 14b (US-14b.5): el aviso de valorar el evento usa el localStorage de expo-sqlite y el
// modal llama al caso de uso de la gamificación.
const mockSubmitEventRating = jest.fn<(input: unknown) => Promise<unknown>>();
jest.mock('../../src/providers/GamificationProvider', () => ({
  useGamification: () => ({ useCases: { submitEventRating: mockSubmitEventRating } }),
}));
const almacen = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (clave: string) => almacen.get(clave) ?? null,
  setItem: (clave: string, valor: string) => void almacen.set(clave, valor),
  removeItem: (clave: string) => void almacen.delete(clave),
};
const CLAVE_AVISO = 'yourway:valorar-evento';
const AVISO = { eventoId: 'ev-fin', titulo: 'Feria Tech', rol: 'VIP' };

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

describe('[US-14b.5] aviso «Valora [título]» tras la finalización', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    almacen.clear();
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  });

  it('sin la clave no muestra el aviso', async () => {
    await render(<UnirseEventoScreen />);

    expect(screen.queryByTestId('aviso-valorar-evento')).toBeNull();
  });

  it('«Ahora no» oculta el aviso y borra la clave para que no vuelva a salir', async () => {
    almacen.set(CLAVE_AVISO, JSON.stringify(AVISO));
    await render(<UnirseEventoScreen />);

    expect(screen.getByText('Valora Feria Tech')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Ahora no' }));

    expect(screen.queryByTestId('aviso-valorar-evento')).toBeNull();
    expect(almacen.has(CLAVE_AVISO)).toBe(false);
    expect(mockSubmitEventRating).not.toHaveBeenCalled();
  });

  it('«Valorar» abre ValorarEventoModal y al enviar se borra la clave', async () => {
    almacen.set(CLAVE_AVISO, JSON.stringify(AVISO));
    mockSubmitEventRating.mockResolvedValue({});
    await render(<UnirseEventoScreen />);

    await fireEvent.press(screen.getByRole('button', { name: 'Valorar Feria Tech' }));
    await fireEvent.press(screen.getByRole('button', { name: '4 estrellas' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar' }));

    expect(mockSubmitEventRating).toHaveBeenCalledWith({
      userId: 'nora',
      eventoId: 'ev-fin',
      rol: 'VIP',
      score: 4,
      comment: '',
    });
    await waitFor(() => expect(almacen.has(CLAVE_AVISO)).toBe(false));
    expect(screen.queryByTestId('aviso-valorar-evento')).toBeNull();
  });

  it('[US-06.3] el aviso pasa la auditoría de etiquetas y contraste', async () => {
    almacen.set(CLAVE_AVISO, JSON.stringify(AVISO));
    await render(<UnirseEventoScreen />);

    const raiz = screen.container as unknown as HostNode;
    expect(findUnlabeledInteractive(raiz)).toEqual([]);
    expect(formatContrastIssues(findContrastIssues(raiz))).toEqual([]);
  });

  it('«Escríbenos» abre el correo de altas de organizadores con el email de la cuenta', async () => {
    mockOpenURL.mockResolvedValue(true);
    await render(<UnirseEventoScreen />);

    await fireEvent.press(screen.getByRole('link', { name: 'Escríbenos para organizar un evento' }));

    expect(mockOpenURL).toHaveBeenCalledTimes(1);
    const url = mockOpenURL.mock.calls[0][0];
    expect(url.startsWith('mailto:i32gacoj@uco.es?')).toBe(true);
    expect(decodeURIComponent(url)).toContain('Email de mi cuenta en la app: n@t.com');
  });

  it('si no hay app de correo, muestra la dirección', async () => {
    mockOpenURL.mockRejectedValue(new Error('sin app de correo'));
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await render(<UnirseEventoScreen />);

    await fireEvent.press(screen.getByRole('link', { name: 'Escríbenos para organizar un evento' }));

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByText(/Escribe a i32gacoj@uco\.es/)).toBeTruthy();
  });
});
