import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { describeStampScan, type StampScanResult } from '../../src/domain/nfc/stampScan';
import ScannerScreen from '../../src/screens/ScannerScreen';
import {
    findContrastIssues,
    findUnlabeledInteractive,
    formatContrastIssues,
    type HostNode,
} from '../helpers/accessibilityAudit';

const STAND = { id: 's-tech', name: 'Tech Solutions' };

const mockScan = jest.fn();
const mockCancel = jest.fn();
const mockClearResult = jest.fn();
const mockCerrarValoracion = jest.fn();
const mockCerrarReto = jest.fn();
const mockPush = jest.fn();

const RETO = {
    id: 'r1',
    standId: STAND.id,
    tipo: 'MINIJUEGO' as const,
    minijuegoId: 'caida',
    puntuacionMinima: 40,
    limiteSegundos: null,
};
type RetoPendiente = { stand: typeof STAND; reto: typeof RETO; intentosRestantes: number };

function baseState() {
    return {
        canUse: true,
        scanning: false,
        result: null as ReturnType<typeof describeStampScan>,
        error: null as string | null,
        scan: mockScan,
        cancel: mockCancel,
        clearResult: mockClearResult,
        standParaValorar: null as typeof STAND | null,
        cerrarValoracion: mockCerrarValoracion,
        retoPendiente: null as RetoPendiente | null,
        cerrarReto: mockCerrarReto,
    };
}

let mockState = baseState();

jest.mock('../../src/hooks/useStampScanner', () => ({ useStampScanner: () => mockState }));
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
// `ValorarStandModal` (Spec 14b) lee el perfil y el caso de uso de valorar.
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: null }) }));
jest.mock('../../src/providers/GamificationProvider', () => ({
    useGamification: () => ({ useCases: { submitStandRating: jest.fn() } }),
}));

const conResultado = (result: StampScanResult) => ({ ...baseState(), result: describeStampScan(result) });

function auditar() {
    const raiz = screen.container as unknown as HostNode;
    return { sinEtiqueta: findUnlabeledInteractive(raiz), contraste: formatContrastIssues(findContrastIssues(raiz)) };
}

describe('[TASK-22] pantalla del escáner de sellos', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockState = baseState();
    });

    it('sin evento activo no muestra el botón de escanear', async () => {
        mockState = { ...baseState(), canUse: false };
        await render(<ScannerScreen />);

        expect(screen.getByText('Únete a un evento para conseguir sellos de sus estands.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Escanear estand' })).toBeNull();
    });

    it('el botón «Escanear estand» lanza la lectura', async () => {
        await render(<ScannerScreen />);

        await fireEvent.press(screen.getByRole('button', { name: 'Escanear estand' }));
        expect(mockScan).toHaveBeenCalledTimes(1);
    });

    it('mientras lee se puede cancelar y el botón queda ocupado', async () => {
        mockState = { ...baseState(), scanning: true };
        await render(<ScannerScreen />);

        expect(screen.getByText('Acerca el móvil al estand…')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Leyendo etiqueta' }).props.accessibilityState).toEqual(
            expect.objectContaining({ disabled: true, busy: true }),
        );
        await fireEvent.press(screen.getByRole('button', { name: 'Cancelar lectura' }));
        expect(mockCancel).toHaveBeenCalled();
    });

    it('un sello nuevo muestra la confirmación con los puntos', async () => {
        mockState = { ...conResultado({ kind: 'NEW_STAMP', stand: STAND, xp: 100, logros: [] }), standParaValorar: STAND };
        await render(<ScannerScreen />);

        expect(screen.getByTestId('stamp-result-success')).toBeTruthy();
        expect(screen.getByText('¡Sello conseguido!')).toBeTruthy();
        expect(screen.getByText('Has conseguido el sello de Tech Solutions. +100 XP.')).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Escanear otro estand' }));
        expect(mockClearResult).toHaveBeenCalled();
    });

    it('[US-14b.2] tras un sello nuevo ofrece valorar el estand y «Ahora no» lo cierra', async () => {
        mockState = { ...conResultado({ kind: 'NEW_STAMP', stand: STAND, xp: 100, logros: [] }), standParaValorar: STAND };
        await render(<ScannerScreen />);

        expect(screen.getByText('¿Qué te ha parecido este estand?')).toBeTruthy();
        expect(screen.getByRole('header', { name: 'Tech Solutions' })).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Ahora no' }));

        expect(mockCerrarValoracion).toHaveBeenCalledTimes(1);
    });

    it('sin estand para valorar no muestra el modal', async () => {
        mockState = conResultado({ kind: 'ALREADY_STAMPED', stand: STAND });
        await render(<ScannerScreen />);

        expect(screen.queryByText('¿Qué te ha parecido este estand?')).toBeNull();
    });

    it('un sello repetido muestra «Ya tenías este sello», no un error', async () => {
        mockState = conResultado({ kind: 'ALREADY_STAMPED', stand: STAND });
        await render(<ScannerScreen />);

        expect(screen.getByTestId('stamp-result-info')).toBeTruthy();
        expect(screen.getByText('Ya tenías este sello')).toBeTruthy();
    });

    it('una pulsera o una puerta indican que no es un estand', async () => {
        mockState = conResultado({ kind: 'NOT_A_STAND', tagType: 'USER_WRISTBAND' });
        const view = await render(<ScannerScreen />);
        expect(screen.getByText('No es un estand')).toBeTruthy();
        expect(screen.getByText(/Has escaneado una pulsera/)).toBeTruthy();
        await view.unmount();

        mockState = conResultado({ kind: 'NOT_A_STAND', tagType: 'ZONE_CHECKPOINT' });
        await render(<ScannerScreen />);
        expect(screen.getByText(/Has escaneado el control de una puerta/)).toBeTruthy();
    });

    it('[US-06.3] pasa la auditoría de etiquetas y contraste en todos los estados', async () => {
        const estados = [
            baseState(),
            { ...baseState(), canUse: false },
            { ...baseState(), scanning: true },
            { ...baseState(), error: 'No se pudo guardar el sello. Inténtalo de nuevo.' },
            conResultado({ kind: 'NEW_STAMP', stand: STAND, xp: 100, logros: [] }),
            { ...conResultado({ kind: 'NEW_STAMP', stand: STAND, xp: 100, logros: [] }), standParaValorar: STAND },
            conResultado({ kind: 'ALREADY_STAMPED', stand: STAND }),
            conResultado({ kind: 'NOT_A_STAND', tagType: 'ZONE_CHECKPOINT' }),
            conResultado({ kind: 'READ_FAILED', reason: 'TIMEOUT' }),
        ];

        for (const estado of estados) {
            mockState = estado;
            const view = await render(<ScannerScreen />);
            expect(auditar()).toEqual({ sinEtiqueta: [], contraste: [] });
            await view.unmount();
        }
    });

    it('[US-13.3] un estand con reto ofrece «Empezar reto» y abre su pantalla', async () => {
        const result = { kind: 'CHALLENGE_REQUIRED', stand: STAND, reto: RETO, intentosRestantes: 3 } as const;
        mockState = { ...conResultado(result), retoPendiente: { stand: STAND, reto: RETO, intentosRestantes: 3 } };
        await render(<ScannerScreen />);

        expect(screen.getByText('Supera el reto del estand')).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Empezar el reto de Tech Solutions' }));

        expect(mockCerrarReto).toHaveBeenCalledTimes(1);
        expect(mockClearResult).toHaveBeenCalledTimes(1);
        expect(mockPush).toHaveBeenCalledWith({ pathname: '/reto/[standId]', params: { standId: STAND.id } });
        expect(auditar()).toEqual({ sinEtiqueta: [], contraste: [] });
    });

    it('[US-13.4] con los intentos agotados no ofrece el reto', async () => {
        mockState = conResultado({ kind: 'CHALLENGE_EXHAUSTED', stand: STAND });
        await render(<ScannerScreen />);

        expect(screen.getByText('Reto agotado')).toBeTruthy();
        expect(screen.queryByRole('button', { name: /Empezar el reto/ })).toBeNull();
    });
});