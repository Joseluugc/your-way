import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ContactoGuardado } from '../../src/database/LeadRepository';
import { describeLeadScan, MENSAJE_DATOS_AL_SINCRONIZAR, type LeadScanResult } from '../../src/domain/b2b/leadScan';
import ContactosScreen from '../../src/screens/ContactosScreen';
import {
    findContrastIssues,
    findUnlabeledInteractive,
    formatContrastIssues,
    type HostNode,
} from '../helpers/accessibilityAudit';

const LUIS = 'f1540000-0000-4000-8000-000000000102';

const mockLeerPulsera = jest.fn();
const mockCancelar = jest.fn();
const mockLimpiarResultado = jest.fn();
const mockAbrirLinkedin = jest.fn();

function baseState() {
    return {
        puedeUsar: true,
        leyendo: false,
        resultado: null as ReturnType<typeof describeLeadScan>,
        error: null as string | null,
        contactos: [] as ContactoGuardado[],
        huboDescartados: false,
        leerPulsera: mockLeerPulsera,
        cancelar: mockCancelar,
        limpiarResultado: mockLimpiarResultado,
        abrirLinkedin: mockAbrirLinkedin,
    };
}

let mockState = baseState();

jest.mock('../../src/hooks/useContactos', () => ({ useContactos: () => mockState }));
// La tarjeta de «Mi pulsera» lee SQLite: aquí basta con saber que está.
jest.mock('../../src/components/TarjetaMiPulsera', () => ({ __esModule: true, default: () => null }));

const conResultado = (result: LeadScanResult) => ({ ...baseState(), resultado: describeLeadScan(result) });

const contacto = (parcial: Partial<ContactoGuardado>): ContactoGuardado => ({
    id: 'lead-1',
    scannedUserId: LUIS,
    nombre: null,
    apellidos: null,
    empresa: null,
    linkedinUrl: null,
    email: null,
    telefono: null,
    scannedAt: '2026-12-07T11:00:00.000Z',
    pendiente: true,
    ...parcial,
});

function auditar() {
    const raiz = screen.container as unknown as HostNode;
    return { sinEtiqueta: findUnlabeledInteractive(raiz), contraste: formatContrastIssues(findContrastIssues(raiz)) };
}

describe('[US-15.4][US-15.5] pantalla de contactos (lectura networking y lista)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockState = baseState();
    });

    it('sin evento activo no ofrece la lectura', async () => {
        mockState = { ...baseState(), puedeUsar: false };
        await render(<ContactosScreen />);

        expect(screen.getByText('Únete a un evento para guardar los contactos de otros asistentes.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Iniciar lectura networking' })).toBeNull();
    });

    it('el botón «Lectura networking» lanza la lectura', async () => {
        await render(<ContactosScreen />);

        expect(screen.getByText('Lectura networking')).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Iniciar lectura networking' }));
        expect(mockLeerPulsera).toHaveBeenCalledTimes(1);
    });

    it('mientras lee se puede cancelar y el botón queda ocupado', async () => {
        mockState = { ...baseState(), leyendo: true };
        await render(<ContactosScreen />);

        expect(screen.getByRole('button', { name: 'Leyendo pulsera' }).props.accessibilityState).toEqual(
            expect.objectContaining({ disabled: true, busy: true }),
        );
        await fireEvent.press(screen.getByRole('button', { name: 'Cancelar lectura' }));
        expect(mockCancelar).toHaveBeenCalled();
    });

    it('un contacto nuevo sin datos avisa de que llegarán al sincronizar', async () => {
        mockState = {
            ...conResultado({ kind: 'NEW_CONTACT', scannedUserId: LUIS, nombre: null }),
            contactos: [contacto({})],
        };
        await render(<ContactosScreen />);

        expect(screen.getByTestId('lead-result-success')).toBeTruthy();
        expect(screen.getByText('Contacto guardado')).toBeTruthy();
        expect(screen.getByText(MENSAJE_DATOS_AL_SINCRONIZAR)).toBeTruthy();
        expect(screen.getByText('Contacto pendiente de sincronizar')).toBeTruthy();
        await fireEvent.press(screen.getByRole('button', { name: 'Leer otra pulsera' }));
        expect(mockLimpiarResultado).toHaveBeenCalled();
    });

    it('un contacto repetido o la propia pulsera no son un error', async () => {
        mockState = conResultado({ kind: 'ALREADY_CONTACT', scannedUserId: LUIS, nombre: 'Luis' });
        const vista = await render(<ContactosScreen />);
        expect(screen.getByTestId('lead-result-info')).toBeTruthy();
        expect(screen.getByText('Luis ya está en tus contactos de este evento.')).toBeTruthy();
        await vista.unmount();

        mockState = conResultado({ kind: 'OWN_WRISTBAND' });
        await render(<ContactosScreen />);
        expect(screen.getByTestId('lead-result-warning')).toBeTruthy();
        expect(screen.getByText('Es tu pulsera')).toBeTruthy();
    });

    it('[US-15.5] lista los contactos con nombre, empresa y enlace a LinkedIn', async () => {
        mockState = {
            ...baseState(),
            contactos: [
                contacto({
                    id: 'a',
                    nombre: 'Luis Pérez',
                    empresa: 'Acme',
                    linkedinUrl: 'https://www.linkedin.com/in/luis',
                    pendiente: false,
                }),
                contacto({ id: 'b' }),
            ],
        };
        await render(<ContactosScreen />);

        expect(screen.getByText('Tus contactos en este evento (2)')).toBeTruthy();
        expect(screen.getByText('Luis Pérez')).toBeTruthy();
        expect(screen.getByText('Acme')).toBeTruthy();
        expect(screen.getAllByTestId('contacto')).toHaveLength(2);
        await fireEvent.press(screen.getByRole('link', { name: 'Abrir el LinkedIn de Luis Pérez' }));
        expect(mockAbrirLinkedin).toHaveBeenCalledWith('https://www.linkedin.com/in/luis');
    });

    it('al pulsar un contacto se abre su ficha con nombre, apellidos, correo y teléfono', async () => {
        mockState = {
            ...baseState(),
            contactos: [
                contacto({
                    nombre: 'Luis',
                    apellidos: 'Pérez Gil',
                    email: 'luis@acme.es',
                    telefono: '+34600111222',
                    pendiente: false,
                }),
            ],
        };
        await render(<ContactosScreen />);

        await fireEvent.press(screen.getByRole('button', { name: 'Luis Pérez Gil' }));
        expect(screen.getByTestId('ficha-contacto')).toBeTruthy();
        expect(screen.getByLabelText('Apellidos: Pérez Gil')).toBeTruthy();
        expect(screen.getByLabelText('Correo: luis@acme.es')).toBeTruthy();
        expect(screen.getByLabelText('Teléfono: +34600111222')).toBeTruthy();
        expect(auditar()).toEqual({ sinEtiqueta: [], contraste: [] });
        await fireEvent.press(screen.getByRole('button', { name: 'Cerrar ficha' }));
        expect(screen.queryByTestId('ficha-contacto')).toBeNull();
    });

    it('la ficha de quien no comparte su contacto lo indica', async () => {
        mockState = { ...baseState(), contactos: [contacto({ nombre: 'Lucía', apellidos: 'Martín', pendiente: false })] };
        await render(<ContactosScreen />);

        await fireEvent.press(screen.getByRole('button', { name: 'Lucía Martín' }));
        expect(screen.getByText('Esta persona no comparte su correo ni su teléfono.')).toBeTruthy();
    });

    it('[US-15.5] un contacto sin datos aparece como pendiente de sincronizar', async () => {
        mockState = { ...baseState(), contactos: [contacto({})] };
        await render(<ContactosScreen />);

        expect(screen.getByText('Contacto pendiente de sincronizar')).toBeTruthy();
        expect(screen.getByText('Sus datos llegarán cuando el móvil se sincronice.')).toBeTruthy();
        expect(screen.queryByRole('link')).toBeNull();
    });

    it('[US-15.5] un LinkedIn que no pasa la validación se muestra como texto, sin enlace', async () => {
        mockState = {
            ...baseState(),
            contactos: [contacto({ nombre: 'Luis', linkedinUrl: 'https://evil.com/linkedin.com', pendiente: false })],
        };
        await render(<ContactosScreen />);

        expect(screen.getByText('https://evil.com/linkedin.com')).toBeTruthy();
        expect(screen.queryByRole('link')).toBeNull();
    });

    it('[US-15.5] sin contactos muestra el estado vacío', async () => {
        await render(<ContactosScreen />);

        expect(screen.getByTestId('contactos-vacio')).toBeTruthy();
        expect(screen.getByText('Aún no tienes contactos')).toBeTruthy();
        expect(screen.getByText('Tus contactos en este evento (0)')).toBeTruthy();
    });

    it('[US-06.3] pasa la auditoría de etiquetas y contraste en todos los estados', async () => {
        const estados = [
            baseState(),
            { ...baseState(), puedeUsar: false },
            { ...baseState(), leyendo: true },
            { ...baseState(), error: 'No se pudo guardar el contacto. Inténtalo de nuevo.' },
            conResultado({ kind: 'NEW_CONTACT', scannedUserId: LUIS, nombre: 'Luis' }),
            conResultado({ kind: 'OTHER_EVENT' }),
            conResultado({ kind: 'READ_FAILED', reason: 'TIMEOUT' }),
            {
                ...baseState(),
                contactos: [
                    contacto({}),
                    contacto({ id: 'c', nombre: 'Ana', empresa: 'Acme', linkedinUrl: 'https://linkedin.com/in/ana' }),
                    contacto({ id: 'd', nombre: 'Eva', linkedinUrl: 'linkedin.com/in/eva' }),
                ],
            },
        ];

        for (const estado of estados) {
            mockState = estado;
            const vista = await render(<ContactosScreen />);
            expect(auditar()).toEqual({ sinEtiqueta: [], contraste: [] });
            await vista.unmount();
        }
    });

    it('[US-15.5] avisa si la sincronización descartó un contacto que no se pudo verificar', async () => {
        await render(<ContactosScreen />);
        expect(screen.queryByTestId('contactos-descartados')).toBeNull();

        mockState = { ...baseState(), huboDescartados: true };
        await render(<ContactosScreen />);

        expect(screen.getByText('Se descartó un contacto que no se pudo verificar.')).toBeTruthy();
        expect(auditar().contraste).toEqual([]);
    });
});
