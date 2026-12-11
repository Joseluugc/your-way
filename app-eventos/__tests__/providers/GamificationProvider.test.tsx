import React from 'react';
import { Pressable, Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import type { SyncGamificationContext } from '../../src/domain/gamification/syncGamification';
import { GamificationProvider, useGamification } from '../../src/providers/GamificationProvider';

// Spec 14a (TASK-52): cuándo se lanza syncGamification. El caso de uso se sustituye por un espía.
const mockSync = jest.fn(async (_context: SyncGamificationContext) => ({
  sinSesion: false,
  subidas: 0,
  descartadas: 0,
  rankingActualizado: true,
}));
let mockPerfil: PerfilActivo | null = null;
let mockOnline = true;
const mockEventos = [
  { id: 'evento-admin', organizador_id: 'admin-1', finalizado_at: null, deleted_at: null },
];

// Misma base en cada render, como el SQLiteProvider real.
const mockDatabase = {};
jest.mock('expo-sqlite', () => ({
  useSQLiteContext: () => mockDatabase,
  addDatabaseChangeListener: () => ({ remove: () => {} }),
}));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
jest.mock('../../src/hooks/useConexion', () => ({ useConexion: () => mockOnline }));
jest.mock('../../src/lib/supabase', () => ({ ensureSession: async () => true }));
jest.mock('../../src/sync/supabaseGamificationRemote', () => ({ supabaseRatingsRemote: {} }));
jest.mock('../../src/database/GamificationRepository', () => ({
  GamificationRepository: function GamificationRepository(this: Record<string, unknown>) {
    // Spec 17: la reconciliación de logros de los sellos no encuentra nada que dar.
    this.listLogrosDeEstandsSellados = async () => [];
  },
}));
jest.mock('../../src/database/eventQueries', () => ({ getEventos: async () => mockEventos }));
jest.mock('../../src/domain/gamification/registerGamificationModule', () => ({
  registerGamificationModule: () => () => {},
}));
// Spec 14b (US-14b.2): el caso de uso de valorar se sustituye por un espía.
const mockSubmitStandRating = jest.fn<(deps: unknown, input: unknown) => Promise<unknown>>();
jest.mock('../../src/domain/gamification/submitStandRating', () => ({
  submitStandRating: (deps: unknown, input: unknown) => mockSubmitStandRating(deps, input),
}));
const mockPlayHaptic = jest.fn(async (_tipo: string) => undefined);
jest.mock('../../src/lib/haptics', () => ({ toqueLigero: async () => undefined, playHaptic: (tipo: string) => mockPlayHaptic(tipo) }));
jest.mock('../../src/domain/gamification/syncGamification', () => ({
  ...jest.requireActual<object>('../../src/domain/gamification/syncGamification'),
  createSyncGamification: () => mockSync,
}));

const ANA: PerfilActivo = {
  id: 'ana',
  nombre: 'Ana',
  email: 'ana@x',
  rol: 'USER',
  evento: { id: 'evento-demo', titulo: 'Demo', rol: 'ATTENDEE' },
};

function BotonValorar() {
  const { sincronizar } = useGamification();
  return (
    <Pressable accessibilityRole="button" onPress={sincronizar}>
      <Text>Valorar</Text>
    </Pressable>
  );
}

const montar = () =>
  render(
    <GamificationProvider>
      <BotonValorar />
    </GamificationProvider>,
  );

const VALORACION = { userId: 'ana', eventoId: 'evento-demo', standId: 's-1', score: 4 };

function BotonEnviarValoracion() {
  const { useCases } = useGamification();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => void useCases.submitStandRating(VALORACION).catch(() => undefined)}
    >
      <Text>Enviar valoración</Text>
    </Pressable>
  );
}

describe('[US-14a.2] GamificationProvider lanza la sincronización de valoraciones', () => {
  beforeEach(() => {
    mockSync.mockClear();
    mockPerfil = ANA;
    mockOnline = true;
  });

  it('al montar, con el evento del perfil', async () => {
    await montar();
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(1));
    expect(mockSync).toHaveBeenCalledWith({
      eventoId: 'evento-demo',
      esOrganizador: false,
      userId: ANA.id,
      rolEvento: 'ATTENDEE',
    });
  });

  it('el ADMIN sincroniza su evento activo como organizador', async () => {
    mockPerfil = { id: 'admin-1', nombre: 'Elena', email: 'e@x', rol: 'ADMIN', evento: null };
    await montar();
    await waitFor(() =>
      expect(mockSync).toHaveBeenCalledWith({
        eventoId: 'evento-admin',
        esOrganizador: true,
        userId: null,
        rolEvento: null,
      }),
    );
  });

  it('sin perfil no sincroniza', async () => {
    mockPerfil = null;
    await montar();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockSync).not.toHaveBeenCalled();
  });

  it('al recuperar la conexión, y no al perderla', async () => {
    mockOnline = false;
    const vista = await montar();
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(1));

    mockOnline = true;
    await vista.rerender(
      <GamificationProvider>
        <BotonValorar />
      </GamificationProvider>,
    );
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(2));

    mockOnline = false;
    await vista.rerender(
      <GamificationProvider>
        <BotonValorar />
      </GamificationProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockSync).toHaveBeenCalledTimes(2);
  });

  it('sincronizar (tras valorar) solo lanza si hay conexión', async () => {
    await montar();
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(1));

    await fireEvent.press(screen.getByRole('button', { name: 'Valorar' }));
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(2));

    mockOnline = false;
    await screen.rerender(
      <GamificationProvider>
        <BotonValorar />
      </GamificationProvider>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Valorar' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockSync).toHaveBeenCalledTimes(2);
  });
});

describe('[US-14b.2] useCases.submitStandRating pide la sincronización', () => {
  beforeEach(() => {
    mockSync.mockClear();
    mockSubmitStandRating.mockReset();
    mockPerfil = ANA;
    mockOnline = true;
  });

  const montarConEnvio = () =>
    render(
      <GamificationProvider>
        <BotonEnviarValoracion />
      </GamificationProvider>,
    );

  it('llama a sincronizar después de guardar la valoración, no antes', async () => {
    let terminarGuardado: (valor: unknown) => void = () => undefined;
    mockSubmitStandRating.mockImplementation(
      () => new Promise((resolve) => {
        terminarGuardado = resolve;
      }),
    );
    await montarConEnvio();
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(1)); // sincronización al montar

    await fireEvent.press(screen.getByRole('button', { name: 'Enviar valoración' }));
    expect(mockSubmitStandRating).toHaveBeenCalledWith(expect.anything(), VALORACION);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockSync).toHaveBeenCalledTimes(1); // aún guardando: no sincroniza

    terminarGuardado({});
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(2));
  });

  it('si guardar falla no pide la sincronización', async () => {
    mockSubmitStandRating.mockRejectedValue(new Error('RatingError'));
    await montarConEnvio();
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(1));

    await fireEvent.press(screen.getByRole('button', { name: 'Enviar valoración' }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockSync).toHaveBeenCalledTimes(1);
  });
});

function BotonAviso({ kind }: { kind: 'STAMP_SUCCESS' | 'ACHIEVEMENT_UNLOCKED' }) {
  const { bus } = useGamification();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => bus.publish('HapticFeedbackRequested', { v: 1, kind, requestedAt: '2026-12-05T10:00:00.000Z' })}
    >
      <Text>{kind}</Text>
    </Pressable>
  );
}

describe('[US-13.7] GamificationProvider y los avisos de vibración', () => {
  beforeEach(() => {
    mockPlayHaptic.mockClear();
    mockPerfil = ANA;
  });

  it('vibra con un logro y no con STAMP_SUCCESS, que ya vibra en la pantalla que sella', async () => {
    await render(
      <GamificationProvider>
        <BotonAviso kind="STAMP_SUCCESS" />
        <BotonAviso kind="ACHIEVEMENT_UNLOCKED" />
      </GamificationProvider>,
    );

    fireEvent.press(screen.getByText('STAMP_SUCCESS'));
    expect(mockPlayHaptic).not.toHaveBeenCalled();

    fireEvent.press(screen.getByText('ACHIEVEMENT_UNLOCKED'));
    expect(mockPlayHaptic).toHaveBeenCalledWith('success');
  });
});
