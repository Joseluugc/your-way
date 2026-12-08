import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { ComponentType, PropsWithChildren } from 'react';
import { Text } from 'react-native';
import { act, screen } from '@testing-library/react-native';
import RootLayout from '../../src/app/_layout';
import TabsLayout from '../../src/app/(tabs)/_layout';
import type { PerfilActivo, RolEvento } from '../../src/domain/auth/authTypes';
import type { EstadoAuth } from '../../src/providers/AuthProvider';

// Ver tabsPorRol.test.tsx: se carga sin tipos para no romper los matchers en `tsc`.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { renderRouter } = require('expo-router/testing-library') as {
  renderRouter: (rutas: Record<string, ComponentType>, opciones: { initialUrl: string }) => Promise<unknown>;
};

// El layout raíz monta SQLite y los providers de datos: aquí solo importa la navegación,
// así que se sustituyen por componentes que pintan a sus hijos. Se definen dentro de cada
// fábrica porque `jest.mock` se eleva por encima de las constantes del fichero.
jest.mock('expo-sqlite', () => ({
  SQLiteProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../../src/database/initializeDatabase', () => ({ initializeAppDatabase: jest.fn() }));
jest.mock('../../src/providers/SyncProvider', () => ({
  SyncProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../../src/providers/GamificationProvider', () => ({
  GamificationProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../../src/providers/AvisosRecompensaProvider', () => ({
  AvisosRecompensaProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../../src/providers/NotificationProvider', () => ({
  NotificationProvider: ({ children }: PropsWithChildren) => children,
}));
jest.mock('../../src/providers/NfcReaderProvider', () => ({
  NfcReaderProvider: ({ children }: PropsWithChildren) => children,
}));

// `useAuth` reactivo, como el contexto real: cambiar el perfil vuelve a pintar los layouts.
type MockAuth = { estado: EstadoAuth; perfil: PerfilActivo | null };
let mockAuth: MockAuth = { estado: 'sin-sesion', perfil: null };
const mockSuscriptores = new Set<() => void>();
function cambiarAuth(nuevo: MockAuth) {
  mockAuth = nuevo;
  for (const avisar of mockSuscriptores) avisar();
}
// El botón "Abandonar evento" de la cabecera tiene su propio test.
jest.mock('../../src/hooks/useMembresia', () => ({
  useMembresia: () => ({ abandonar: jest.fn(), conectado: true }),
}));
jest.mock('../../src/providers/AuthProvider', () => {
  const { useSyncExternalStore } = require('react') as typeof import('react');
  const suscribir = (avisar: () => void) => {
    mockSuscriptores.add(avisar);
    return () => mockSuscriptores.delete(avisar);
  };
  return {
    AuthProvider: ({ children }: PropsWithChildren) => children,
    useAuth: () => ({ ...useSyncExternalStore(suscribir, () => mockAuth), logout: jest.fn() }),
  };
});

const BASE = { id: 'u1', nombre: 'Prueba', email: 'prueba@yourway.demo' };
const conPerfil = (perfil: PerfilActivo) => ({ estado: 'con-sesion' as const, perfil });
const USER_SIN_EVENTO = conPerfil({ ...BASE, rol: 'USER', evento: null });
const ADMIN = conPerfil({ ...BASE, rol: 'ADMIN', evento: null });
const miembro = (rol: RolEvento) =>
  conPerfil({ ...BASE, rol: 'USER', evento: { id: 'e1', titulo: 'Presentación Your Way', rol } });

const pantalla = (texto: string) => {
  const Pantalla = () => <Text>{`pantalla ${texto}`}</Text>;
  Pantalla.displayName = `Pantalla(${texto})`;
  return Pantalla;
};

// Layouts reales (raíz y pestañas) con pantallas mínimas: se prueba la navegación.
const rutas = {
  _layout: RootLayout,
  login: pantalla('login'),
  unirse: pantalla('unirse'),
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': pantalla('resumen'),
  '(tabs)/mapa': pantalla('mapa'),
  '(tabs)/pasaporte': pantalla('pasaporte'),
  '(tabs)/escaner': pantalla('escaner'),
  '(tabs)/puertas': pantalla('puertas'),
  '(tabs)/nfc': pantalla('nfc'),
};

describe('[US-08.1] [US-09b.2] navegación raíz según la sesión y el evento', () => {
  beforeEach(() => {
    mockAuth = { estado: 'sin-sesion', perfil: null };
  });

  it.each(['/', '/unirse', '/mapa'])('sin sesión, %s lleva al login', async (url) => {
    await renderRouter(rutas, { initialUrl: url });

    expect(screen.getByText('pantalla login')).toBeOnTheScreen();
  });

  it.each(['/', '/mapa', '/pasaporte', '/login'])(
    'un USER sin evento que abre %s solo ve "Unirse a un evento"',
    async (url) => {
      mockAuth = USER_SIN_EVENTO;
      await renderRouter(rutas, { initialUrl: url });

      expect(screen.getByText('pantalla unirse')).toBeOnTheScreen();
      expect(screen.queryByText('pantalla mapa')).toBeNull();
    },
  );

  it.each([
    ['un ADMIN', ADMIN],
    ['el STAFF del evento', miembro('STAFF')],
    ['un ATTENDEE del evento', miembro('ATTENDEE')],
  ])('%s llega a las pestañas y no puede abrir /unirse', async (_quien, auth) => {
    mockAuth = auth;
    await renderRouter(rutas, { initialUrl: '/unirse' });

    expect(screen.queryByText('pantalla unirse')).toBeNull();
    expect(screen.queryByText('pantalla login')).toBeNull();
  });

  it('un miembro abre directamente una pestaña', async () => {
    mockAuth = miembro('VIP');
    await renderRouter(rutas, { initialUrl: '/mapa' });

    expect(screen.getByText('pantalla mapa')).toBeOnTheScreen();
  });

  it.each([
    ['ATTENDEE', 'pantalla pasaporte'],
    ['STAFF', 'pantalla resumen'],
  ] as const)('al unirse como %s pasa de "Unirse" a su primera pestaña', async (rol, primera) => {
    mockAuth = USER_SIN_EVENTO;
    await renderRouter(rutas, { initialUrl: '/' });
    expect(screen.getByText('pantalla unirse')).toBeOnTheScreen();

    // Lo que hace actualizarEvento: el perfil pasa a tener evento.
    await act(async () => cambiarAuth(miembro(rol)));

    expect(await screen.findByText(primera)).toBeOnTheScreen();
    expect(screen.queryByText('pantalla unirse')).toBeNull();
  });

  it('[US-09b.4] al abandonar el evento vuelve a "Unirse a un evento"', async () => {
    mockAuth = miembro('ATTENDEE');
    await renderRouter(rutas, { initialUrl: '/mapa' });
    expect(screen.getByText('pantalla mapa')).toBeOnTheScreen();

    // Lo que hace abandonar: actualizarEvento(null).
    await act(async () => cambiarAuth(USER_SIN_EVENTO));

    expect(await screen.findByText('pantalla unirse')).toBeOnTheScreen();
  });
});
