import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import type { EventRating } from '../../src/domain/gamification/ports';
import { AuthProvider, useAuth } from '../../src/providers/AuthProvider';

// Spec 14b (US-14b.5): al releer el perfil, si el evento se perdió por la finalización, se guarda
// el aviso para valorarlo. El resto del provider (login, sesión) no se prueba aquí.

const CLAVE_PERFIL = 'yourway:perfil';
const CLAVE_AVISO = 'yourway:valorar-evento';
const FERIA = { id: 'ev-1', titulo: 'Feria Tech', rol: 'ATTENDEE' as const };
const conEvento = (evento: PerfilActivo['evento']): PerfilActivo => ({
  id: 'u-ana',
  nombre: 'Ana',
  email: 'ana@ejemplo.com',
  rol: 'USER',
  evento,
});

const almacen = new Map<string, string>();
const mockLeerPerfil = jest.fn<() => Promise<PerfilActivo>>();
const mockGetEventRating = jest.fn<(userId: string, eventoId: string) => Promise<EventRating | null>>();

jest.mock('expo-network', () => ({ useNetworkState: () => ({ isConnected: true, isInternetReachable: true }) }));
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => ({}) }));
jest.mock('../../src/sync/supabaseAuth', () => ({
  SupabaseAuth: jest.fn().mockImplementation(() => ({
    leerPerfil: () => mockLeerPerfil(),
    cerrarSesion: async () => undefined,
  })),
}));
jest.mock('../../src/database/GamificationRepository', () => ({
  GamificationRepository: jest.fn().mockImplementation(() => ({
    getEventRating: (userId: string, eventoId: string) => mockGetEventRating(userId, eventoId),
  })),
}));

function EventoActual() {
  const { perfil, actualizarEvento } = useAuth();
  return (
    <>
      <Text>{perfil?.evento?.titulo ?? 'Sin evento'}</Text>
      {/* Lo que hace `useMembresia().abandonar` tras la RPC. */}
      <Pressable accessibilityRole="button" onPress={() => actualizarEvento(null)}>
        <Text>Abandonar</Text>
      </Pressable>
    </>
  );
}

const montar = () =>
  render(
    <AuthProvider>
      <EventoActual />
    </AuthProvider>,
  );

describe('[US-14b.5] AuthProvider guarda el aviso de valorar el evento', () => {
  const original = (globalThis as { localStorage?: unknown }).localStorage;

  beforeEach(() => {
    almacen.clear();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (clave: string) => almacen.get(clave) ?? null,
      setItem: (clave: string, valor: string) => void almacen.set(clave, valor),
      removeItem: (clave: string) => void almacen.delete(clave),
    };
    almacen.set(CLAVE_PERFIL, JSON.stringify(conEvento(FERIA)));
    mockLeerPerfil.mockReset();
    mockGetEventRating.mockReset().mockResolvedValue(null);
  });

  afterEach(() => {
    (globalThis as { localStorage?: unknown }).localStorage = original;
  });

  it('al llegar la finalización guarda { eventoId, titulo, rol } antes de quitar el evento', async () => {
    mockLeerPerfil.mockResolvedValue(conEvento(null));
    await montar();

    expect(await screen.findByText('Sin evento')).toBeTruthy();
    expect(mockGetEventRating).toHaveBeenCalledWith('u-ana', 'ev-1');
    expect(JSON.parse(almacen.get(CLAVE_AVISO) ?? 'null')).toEqual({
      eventoId: 'ev-1',
      titulo: 'Feria Tech',
      rol: 'ATTENDEE',
    });
  });

  it('si ya lo había valorado no guarda el aviso', async () => {
    mockLeerPerfil.mockResolvedValue(conEvento(null));
    mockGetEventRating.mockResolvedValue({
      id: 'er-1',
      evento_id: 'ev-1',
      user_id: 'u-ana',
      stars: 5,
      comment: null,
      created_at: '2026-12-05T18:00:00.000Z',
    });
    await montar();

    expect(await screen.findByText('Sin evento')).toBeTruthy();
    expect(almacen.has(CLAVE_AVISO)).toBe(false);
  });

  it('si sigue en el evento no guarda el aviso', async () => {
    mockLeerPerfil.mockResolvedValue(conEvento(FERIA));
    await montar();

    await waitFor(() => expect(mockLeerPerfil).toHaveBeenCalled());
    await waitFor(() => expect(almacen.get(CLAVE_PERFIL)).toBeDefined());
    expect(almacen.has(CLAVE_AVISO)).toBe(false);
  });

  it('el STAFF no recibe el aviso', async () => {
    almacen.set(CLAVE_PERFIL, JSON.stringify(conEvento({ ...FERIA, rol: 'STAFF' })));
    mockLeerPerfil.mockResolvedValue(conEvento(null));
    await montar();

    expect(await screen.findByText('Sin evento')).toBeTruthy();
    expect(almacen.has(CLAVE_AVISO)).toBe(false);
  });

  it('si falla la lectura de SQLite no guarda el aviso, pero actualiza el perfil sin cerrar la sesión', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockLeerPerfil.mockResolvedValue(conEvento(null));
    mockGetEventRating.mockRejectedValue(new Error('disco'));
    await montar();

    expect(await screen.findByText('Sin evento')).toBeTruthy();
    expect(almacen.has(CLAVE_AVISO)).toBe(false);
    expect(almacen.has(CLAVE_PERFIL)).toBe(true);
    warn.mockRestore();
  });

  it('quien abandona el evento por su cuenta no recibe el aviso al releer el perfil', async () => {
    let terminarLectura: (perfil: PerfilActivo) => void = () => undefined;
    mockLeerPerfil.mockImplementation(
      () => new Promise((resolve) => {
        terminarLectura = resolve;
      }),
    );
    await montar();
    expect(screen.getByText('Feria Tech')).toBeTruthy();

    // Abandona (actualizarEvento(null)) y después llega la relectura del perfil sin evento.
    await fireEvent.press(screen.getByRole('button', { name: 'Abandonar' }));
    expect(screen.getByText('Sin evento')).toBeTruthy();
    await act(async () => terminarLectura(conEvento(null)));

    expect(almacen.has(CLAVE_AVISO)).toBe(false);
    expect(mockGetEventRating).not.toHaveBeenCalled();
  });
});
