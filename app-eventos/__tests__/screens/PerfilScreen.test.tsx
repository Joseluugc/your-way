import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import PerfilScreen from '../../src/screens/PerfilScreen';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import type { DatosPerfil, MiPerfil } from '../../src/domain/auth/perfilUsuario';
import {
  findContrastIssues,
  findUnlabeledInteractive,
  formatContrastIssues,
  type HostNode,
} from '../helpers/accessibilityAudit';

const ANA: PerfilActivo = {
  id: 'ana',
  nombre: 'Ana',
  email: 'ana@yourway.demo',
  rol: 'USER',
  evento: { id: 'ev', titulo: 'Feria demo', rol: 'ATTENDEE' },
};
const REMOTO: MiPerfil = {
  nombre: 'Ana',
  apellidos: 'Gómez',
  email: 'ana@yourway.demo',
  telefono: '+34600111222',
  compartirContacto: true,
};

let mockNetwork = { isConnected: true, isInternetReachable: true };
const mockActualizarNombre = jest.fn();
const mockLeer = jest.fn<() => Promise<MiPerfil>>();
const mockGuardar = jest.fn<(datos: DatosPerfil, compartir: boolean) => Promise<void>>();

jest.mock('expo-network', () => ({ useNetworkState: () => mockNetwork }));
jest.mock('../../src/providers/AuthProvider', () => ({
  useAuth: () => ({ perfil: ANA, actualizarNombre: mockActualizarNombre }),
}));
jest.mock('../../src/sync/supabasePerfil', () => ({
  supabasePerfil: {
    leer: () => mockLeer(),
    guardar: (datos: DatosPerfil, compartir: boolean) => mockGuardar(datos, compartir),
  },
}));

function auditar() {
  const raiz = screen.container as unknown as HostNode;
  return { sinEtiqueta: findUnlabeledInteractive(raiz), contraste: formatContrastIssues(findContrastIssues(raiz)) };
}

describe('pestaña «Perfil»', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNetwork = { isConnected: true, isInternetReachable: true };
    mockLeer.mockResolvedValue(REMOTO);
    mockGuardar.mockResolvedValue(undefined);
  });

  it('muestra quién eres y despliega «Mis datos» con el correo de solo lectura', async () => {
    await render(<PerfilScreen />);

    expect(await screen.findByText('Ana Gómez')).toBeOnTheScreen();
    expect(screen.getByText('Evento: Feria demo')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Teléfono, obligatorio')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Mis datos' }));
    expect(screen.getByLabelText('Teléfono, obligatorio').props.value).toBe('+34600111222');
    expect(screen.getByLabelText('Correo: ana@yourway.demo. No se puede cambiar.')).toBeOnTheScreen();
    expect(auditar()).toEqual({ sinEtiqueta: [], contraste: [] });
  });

  it('guarda los datos limpios y actualiza el nombre del perfil', async () => {
    await render(<PerfilScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Mis datos' }));

    await fireEvent.changeText(screen.getByLabelText('Nombre, obligatorio'), ' Ana María ');
    await fireEvent.changeText(screen.getByLabelText('Teléfono, obligatorio'), '+34 611 22 33 44');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar mis datos' }));

    await waitFor(() =>
      expect(mockGuardar).toHaveBeenCalledWith(
        { nombre: 'Ana María', apellidos: 'Gómez', telefono: '+34611223344' },
        true,
      ),
    );
    expect(mockActualizarNombre).toHaveBeenCalledWith('Ana María');
    expect(await screen.findByText('Datos guardados')).toBeOnTheScreen();
  });

  it('no guarda un teléfono no válido', async () => {
    await render(<PerfilScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Mis datos' }));

    await fireEvent.changeText(screen.getByLabelText('Teléfono, obligatorio'), '123');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar mis datos' }));

    expect(await screen.findByText('Escribe un teléfono válido, de 9 a 15 cifras')).toBeOnTheScreen();
    expect(mockGuardar).not.toHaveBeenCalled();
  });

  it('sin red avisa de que hace falta conexión', async () => {
    mockNetwork = { isConnected: false, isInternetReachable: false };
    await render(<PerfilScreen />);

    expect(screen.getByText('Ana')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Mis datos' }));
    expect(screen.getByText('Necesitas conexión para ver y cambiar tus datos.')).toBeOnTheScreen();
    expect(mockLeer).not.toHaveBeenCalled();
  });
});
