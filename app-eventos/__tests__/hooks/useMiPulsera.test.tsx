import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { useMiPulsera } from '../../src/hooks/useMiPulsera';
import { playHaptic } from '../../src/lib/haptics';
import { vincularPulsera, type ResultadoVinculacion } from '../../src/domain/nfc/vincularPulsera';

const mockRequestSync = jest.fn();
const mockReader = {
  kind: 'REAL',
  getAvailability: jest.fn(async () => 'READY'),
  cancel: jest.fn(async () => undefined),
  openSettings: jest.fn(async () => undefined),
};

const mockDb = {};
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => ({ useFocusEffect: (efecto: () => void) => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  useEffect(efecto, [efecto]);
} }));
jest.mock('../../src/lib/haptics', () => ({ toqueLigero: async () => undefined, playHaptic: jest.fn(async () => undefined) }));
jest.mock('../../src/providers/AuthProvider', () => ({
  useAuth: () => ({
    perfil: { id: 'ana', nombre: 'Ana', email: 'a@t.com', rol: 'USER', evento: { id: 'e1', titulo: 'E', rol: 'ATTENDEE' } },
  }),
}));
jest.mock('../../src/providers/NfcReaderProvider', () => ({ useNfcReader: () => ({ reader: mockReader }) }));
jest.mock('../../src/providers/SyncProvider', () => ({
  useSync: () => ({ requestSync: mockRequestSync, pulserasSyncedAt: null }),
}));
jest.mock('../../src/database/PulseraRepository', () => ({
  PulseraRepository: jest.fn().mockImplementation(() => ({
    pulseraActiva: jest.fn(async () => null),
    ultimaPulsera: jest.fn(async () => null),
  })),
}));
jest.mock('../../src/domain/nfc/vincularPulsera', () => ({
  ...jest.requireActual<typeof import('../../src/domain/nfc/vincularPulsera')>(
    '../../src/domain/nfc/vincularPulsera',
  ),
  vincularPulsera: jest.fn(),
}));

const mockedVincular = jest.mocked(vincularPulsera);

describe('[US-15.1] useMiPulsera', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  });

  it('al vincular vibra (success), lo anuncia, lo muestra y pide sincronizar', async () => {
    const resultado: ResultadoVinculacion = { resultado: 'VINCULADA', uid: '04112233445566', revinculada: false };
    mockedVincular.mockResolvedValueOnce(resultado);
    const { result } = await renderHook(() => useMiPulsera());
    await waitFor(() => expect(result.current.disponibilidad).toBe('READY'));
    await waitFor(() => expect(result.current.estado).toEqual({ estado: 'SIN_VINCULAR' }));

    await act(async () => {
      await result.current.vincular();
    });

    expect(mockedVincular).toHaveBeenCalledWith(
      expect.objectContaining({ perfil: { userId: 'ana', eventoId: 'e1' } }),
    );
    expect(jest.mocked(playHaptic)).toHaveBeenCalledWith('success');
    expect(jest.mocked(AccessibilityInfo.announceForAccessibility)).toHaveBeenCalledWith(
      expect.stringContaining('Pulsera vinculada'),
    );
    expect(result.current.respuesta?.exito).toBe(true);
    expect(mockRequestSync).toHaveBeenCalledTimes(1);
  });

  it('un rechazo vibra como error y no pide sincronizar', async () => {
    mockedVincular.mockResolvedValueOnce({ resultado: 'PULSERA_DE_OTRO', uid: '04AA0000000001' });
    const { result } = await renderHook(() => useMiPulsera());
    await waitFor(() => expect(result.current.estado).not.toBeNull());

    await act(async () => {
      await result.current.vincular();
    });

    expect(jest.mocked(playHaptic)).toHaveBeenCalledWith('error');
    expect(result.current.respuesta?.mensaje).toBe('Esta pulsera ya es de otra persona del evento.');
    expect(mockRequestSync).not.toHaveBeenCalled();
  });
});
