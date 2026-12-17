import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import MiPulseraScreen from '../../src/screens/MiPulseraScreen';
import type { EstadoPulsera, RespuestaVinculacion } from '../../src/domain/nfc/vincularPulsera';
import { describirDesvinculacion, describirVinculacion } from '../../src/domain/nfc/vincularPulsera';
import type { NfcAvailability } from '../../src/domain/nfc/nfcReader';
import { confirmAction } from '../../src/utils/dialogs';

const mockVincular = jest.fn(async () => undefined);
const mockDesvincular = jest.fn(async () => undefined);
let mockEstado: EstadoPulsera | null = { estado: 'SIN_VINCULAR' };
let mockDisponibilidad: NfcAvailability | 'CHECKING' = 'READY';
let mockVinculando = false;
let mockRespuesta: RespuestaVinculacion | null = null;

jest.mock('../../src/hooks/useMiPulsera', () => ({
  useMiPulsera: () => ({
    estado: mockEstado,
    disponibilidad: mockDisponibilidad,
    vinculando: mockVinculando,
    desvinculando: false,
    respuesta: mockRespuesta,
    vincular: mockVincular,
    desvincular: mockDesvincular,
    cancelar: jest.fn(),
    abrirAjustesNfc: jest.fn(),
  }),
}));
jest.mock('../../src/utils/dialogs', () => ({
  confirmAction: jest.fn((_t: string, _m: string, _l: string, onConfirm: () => void) => onConfirm()),
}));

const boton = (nombre: string) => screen.getByRole('button', { name: nombre });

describe('[US-15.1] [US-15.2] Mi pulsera', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockEstado = { estado: 'SIN_VINCULAR' };
    mockDisponibilidad = 'READY';
    mockVinculando = false;
    mockRespuesta = null;
  });

  it('sin pulsera muestra que no está vinculada y vincula sin pedir confirmación', async () => {
    await render(<MiPulseraScreen />);

    expect(screen.getByText('Sin pulsera vinculada')).toBeOnTheScreen();
    fireEvent.press(boton('Vincular pulsera'));
    expect(mockVincular).toHaveBeenCalledTimes(1);
    expect(jest.mocked(confirmAction)).not.toHaveBeenCalled();
  });

  it('con la pulsera pendiente muestra su final de UID y que falta confirmarla', async () => {
    mockEstado = { estado: 'PENDIENTE', uid: '04112233445566' };
    await render(<MiPulseraScreen />);

    expect(screen.getByText('Pulsera vinculada ···5566')).toBeOnTheScreen();
    expect(screen.getByText(/Pendiente de confirmar con el servidor/)).toBeOnTheScreen();
  });

  it('revincular pide confirmar que la anterior dejará de funcionar', async () => {
    mockEstado = { estado: 'VINCULADA', uid: '04112233445566' };
    await render(<MiPulseraScreen />);

    fireEvent.press(boton('Vincular otra pulsera'));
    expect(jest.mocked(confirmAction)).toHaveBeenCalledWith(
      'Vincular otra pulsera',
      'La pulsera anterior dejará de funcionar.',
      'Vincular otra',
      expect.any(Function),
    );
    expect(mockVincular).toHaveBeenCalledTimes(1);
  });

  it('avisa si el móvil no tiene NFC y desactiva el botón', async () => {
    mockDisponibilidad = 'UNSUPPORTED';
    await render(<MiPulseraScreen />);

    expect(screen.getByText('! Este móvil no tiene NFC')).toBeOnTheScreen();
    fireEvent.press(boton('Vincular pulsera'));
    expect(mockVincular).not.toHaveBeenCalled();
  });

  it('avisa si el NFC está desactivado', async () => {
    mockDisponibilidad = 'DISABLED';
    await render(<MiPulseraScreen />);

    expect(screen.getByText('! El NFC está desactivado')).toBeOnTheScreen();
  });

  it('muestra la confirmación visual al vincular', async () => {
    mockEstado = { estado: 'PENDIENTE', uid: '04112233445566' };
    mockRespuesta = describirVinculacion({ resultado: 'VINCULADA', uid: '04112233445566', revinculada: false });
    await render(<MiPulseraScreen />);

    expect(screen.getByText('Pulsera vinculada')).toBeOnTheScreen();
    // El icono es decorativo (oculto al lector): el título ya lo dice.
    expect(screen.getByText('✓', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(screen.getByText(/Tu pulsera ···5566 está lista/)).toBeOnTheScreen();
  });

  it('muestra el rechazo de una pulsera de otro miembro', async () => {
    mockRespuesta = describirVinculacion({ resultado: 'PULSERA_DE_OTRO', uid: '04AA0000000001' });
    await render(<MiPulseraScreen />);

    expect(screen.getByText('Esta pulsera ya es de otra persona del evento.')).toBeOnTheScreen();
  });
  it('sin pulsera no ofrece desvincular', async () => {
    await render(<MiPulseraScreen />);

    expect(screen.queryByRole('button', { name: 'Desvincular pulsera' })).toBeNull();
  });

  it('desvincular pide confirmar y libera la pulsera, aunque el móvil no tenga NFC', async () => {
    mockEstado = { estado: 'VINCULADA', uid: '04112233445566' };
    mockDisponibilidad = 'UNSUPPORTED';
    await render(<MiPulseraScreen />);

    fireEvent.press(boton('Desvincular pulsera'));
    expect(jest.mocked(confirmAction)).toHaveBeenCalledWith(
      'Desvincular pulsera',
      expect.stringContaining('Tu pulsera dejará de funcionar'),
      'Desvincular',
      expect.any(Function),
    );
    expect(mockDesvincular).toHaveBeenCalledTimes(1);
  });

  it('mientras se vincula no se puede desvincular', async () => {
    mockEstado = { estado: 'PENDIENTE', uid: '04112233445566' };
    mockVinculando = true;
    await render(<MiPulseraScreen />);

    expect(screen.queryByRole('button', { name: 'Desvincular pulsera' })).toBeNull();
  });

  it('muestra la confirmación al desvincular', async () => {
    mockRespuesta = describirDesvinculacion('04112233445566');
    await render(<MiPulseraScreen />);

    expect(screen.getByText('Pulsera desvinculada')).toBeOnTheScreen();
    expect(screen.getByText(/···5566 ha dejado de funcionar/)).toBeOnTheScreen();
  });
});
