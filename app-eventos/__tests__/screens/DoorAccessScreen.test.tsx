import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { describeDoorResult, type DoorZone } from '../../src/domain/b2b/doorAccess';
import DoorAccessScreen from '../../src/screens/DoorAccessScreen';
import {
    findContrastIssues,
    findUnlabeledInteractive,
    formatContrastIssues,
    type HostNode,
} from '../helpers/accessibilityAudit';

const ZONES: DoorZone[] = [
    { id: 'z-general', name: 'Pabellón General', required_role: 'ATTENDEE' },
    { id: 'z-vip', name: 'Zona VIP & Lounge', required_role: 'VIP' },
];
const MARIA = { id: 'u-maria', name: 'María López', role: 'VIP' as const };
const ANA = { id: 'u-ana', name: 'Ana Gómez', role: 'ATTENDEE' as const };

const mockScan = jest.fn();
const mockSelectZone = jest.fn();
const mockCancel = jest.fn();
const mockClearResult = jest.fn();

function baseState() {
    return {
        canUse: true,
        zones: ZONES,
        zonesLoaded: true,
        selectedZone: ZONES[1] as DoorZone | null,
        selectZone: mockSelectZone,
        scanning: false,
        result: null as ReturnType<typeof describeDoorResult>,
        feedback: null,
        error: null as string | null,
        scan: mockScan,
        cancel: mockCancel,
        clearResult: mockClearResult,
    };
}

let mockState = baseState();

jest.mock('../../src/hooks/useDoorAccess', () => ({ useDoorAccess: () => mockState }));

function auditar() {
    const raiz = screen.container as unknown as HostNode;
    return { sinEtiqueta: findUnlabeledInteractive(raiz), contraste: formatContrastIssues(findContrastIssues(raiz)) };
}

describe('[US-5.2] pantalla de control de accesos en puerta', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockState = baseState();
    });

    it('[US-5.2] sin permiso de staff no muestra los controles', async () => {
        mockState = { ...baseState(), canUse: false };
        await render(<DoorAccessScreen />);

        expect(screen.getByText('Solo el staff del evento puede usar el control de puertas.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Registrar entrada' })).toBeNull();
    });

    it('[US-5.2] lista las zonas, permite elegir una y registrar entrada o salida', async () => {
        await render(<DoorAccessScreen />);

        expect(screen.getByRole('radio', { name: 'Zona VIP & Lounge, requiere VIP' }).props.accessibilityState).toEqual(
            expect.objectContaining({ checked: true }),
        );
        await fireEvent.press(screen.getByRole('radio', { name: 'Pabellón General, requiere Asistente' }));
        expect(mockSelectZone).toHaveBeenCalledWith('z-general');

        await fireEvent.press(screen.getByRole('button', { name: 'Registrar entrada' }));
        await fireEvent.press(screen.getByRole('button', { name: 'Registrar salida' }));
        expect(mockScan).toHaveBeenNthCalledWith(1, 'ENTRY');
        expect(mockScan).toHaveBeenNthCalledWith(2, 'EXIT');
    });

    it('[US-5.2] mientras lee la pulsera se puede cancelar', async () => {
        mockState = { ...baseState(), scanning: true };
        await render(<DoorAccessScreen />);

        expect(screen.getByText('Acerca la pulsera al móvil…')).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Cancelar lectura' }));
        expect(mockCancel).toHaveBeenCalled();
    });

    it('[US-5.2] acceso válido: pantalla verde completa con texto', async () => {
        mockState = { ...baseState(), result: describeDoorResult({ kind: 'ENTRY_GRANTED', user: MARIA }, 'Zona VIP & Lounge') };
        await render(<DoorAccessScreen />);

        expect(screen.getByTestId('door-result-granted')).toBeTruthy();
        expect(screen.getByText('Acceso permitido')).toBeTruthy();
        expect(screen.getByText('María López puede entrar en Zona VIP & Lounge. Entrada registrada.')).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Siguiente lectura' }));
        expect(mockClearResult).toHaveBeenCalled();
    });

    it('[US-5.2] acceso denegado: pantalla roja completa con texto', async () => {
        mockState = { ...baseState(), result: describeDoorResult({ kind: 'ENTRY_DENIED', user: ANA }, 'Zona VIP & Lounge') };
        await render(<DoorAccessScreen />);

        expect(screen.getByTestId('door-result-denied')).toBeTruthy();
        expect(screen.getByText('Acceso denegado')).toBeTruthy();
        expect(screen.getByText('Ana Gómez no tiene permiso para entrar en Zona VIP & Lounge.')).toBeTruthy();
    });

    it('[US-06.3] pasa la auditoría de etiquetas y contraste en todos los estados', async () => {
        const estados = [
            baseState(),
            { ...baseState(), scanning: true },
            { ...baseState(), error: 'No se pudo registrar el acceso. Inténtalo de nuevo.' },
            { ...baseState(), result: describeDoorResult({ kind: 'ENTRY_GRANTED', user: MARIA }, 'Zona VIP & Lounge') },
            { ...baseState(), result: describeDoorResult({ kind: 'ENTRY_DENIED', user: ANA }, 'Zona VIP & Lounge') },
            { ...baseState(), result: describeDoorResult({ kind: 'ALREADY_INSIDE', user: MARIA }, 'Zona VIP & Lounge') },
        ];

        for (const estado of estados) {
            mockState = estado;
            const view = await render(<DoorAccessScreen />);
            expect(auditar()).toEqual({ sinEtiqueta: [], contraste: [] });
            await view.unmount();
        }
    });
});