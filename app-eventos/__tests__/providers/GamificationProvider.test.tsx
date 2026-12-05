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
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDatabase }));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
jest.mock('../../src/hooks/useConexion', () => ({ useConexion: () => mockOnline }));
jest.mock('../../src/lib/supabase', () => ({ ensureSession: async () => true }));
jest.mock('../../src/sync/supabaseGamificationRemote', () => ({ supabaseRatingsRemote: {} }));
jest.mock('../../src/database/GamificationRepository', () => ({
  GamificationRepository: function GamificationRepository() {},
}));
jest.mock('../../src/database/eventQueries', () => ({ getEventos: async () => mockEventos }));
jest.mock('../../src/domain/gamification/registerGamificationModule', () => ({
  registerGamificationModule: () => () => {},
}));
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
  const { sincronizarValoraciones } = useGamification();
  return (
    <Pressable accessibilityRole="button" onPress={sincronizarValoraciones}>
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

describe('[US-14a.2] GamificationProvider lanza la sincronización de valoraciones', () => {
  beforeEach(() => {
    mockSync.mockClear();
    mockPerfil = ANA;
    mockOnline = true;
  });

  it('al montar, con el evento del perfil', async () => {
    await montar();
    await waitFor(() => expect(mockSync).toHaveBeenCalledTimes(1));
    expect(mockSync).toHaveBeenCalledWith({ eventoId: 'evento-demo', esOrganizador: false, userId: ANA.id });
  });

  it('el ADMIN sincroniza su evento activo como organizador', async () => {
    mockPerfil = { id: 'admin-1', nombre: 'Elena', email: 'e@x', rol: 'ADMIN', evento: null };
    await montar();
    await waitFor(() =>
      expect(mockSync).toHaveBeenCalledWith({ eventoId: 'evento-admin', esOrganizador: true, userId: null }),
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

  it('sincronizarValoraciones (tras valorar) solo lanza si hay conexión', async () => {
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
