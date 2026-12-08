import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import type { Stand } from '../../src/domain/map/mapTypes';
import type { RetoStand } from '../../src/domain/retos/reto';
import MiStandScreen from '../../src/screens/MiStandScreen';

const EVENTO = 'evento-demo';
const CARLOS = 'u-carlos';

const stand = (id: string, name: string, owner_id: string | null): Stand => ({
  id,
  name,
  owner_id,
  map_x: 10,
  map_y: 10,
  evento_id: EVENTO,
  zone_id: null,
  deleted_at: null,
  sync_status: 'SYNCED',
});

let mockPerfil: PerfilActivo | null = null;
let mockStands: Stand[] = [];
let mockRetos: RetoStand[] = [];

// Objeto estable: uno nuevo en cada render cambiaría `cargar` y repetiría el efecto sin fin.
const mockDb = {};
jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => mockDb }));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react');
  return { useFocusEffect: (efecto: () => void) => useEffect(efecto, [efecto]) };
});
jest.mock('../../src/lib/supabase', () => require('../helpers/fakeSupabase').fakeSupabaseModule);
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
jest.mock('../../src/database/MapRepository', () => ({
  MapRepository: jest.fn().mockImplementation(() => ({ getStands: async () => mockStands })),
}));
jest.mock('../../src/database/RetoRepository', () => ({
  RetoRepository: jest.fn().mockImplementation(() => ({ getRetosDeEvento: async () => mockRetos })),
}));

describe('[US-13.1] pestaña «Mi stand»', () => {
  beforeEach(() => {
    mockPerfil = {
      id: CARLOS,
      nombre: 'Carlos',
      email: 'c@ejemplo.com',
      rol: 'USER',
      evento: { id: EVENTO, titulo: 'Demo', rol: 'EXHIBITOR' },
    };
    mockStands = [];
    mockRetos = [];
  });

  it('sin stands asignados muestra «No tienes stands asignados»', async () => {
    mockStands = [stand('s-otro', 'De otro', 'u-otro')];
    await render(<MiStandScreen />);

    expect(await screen.findByText('No tienes stands asignados')).toBeTruthy();
    expect(screen.queryByText('De otro')).toBeNull();
  });

  it('[US-17.1] lista sus stands con el resumen de su quiz y su juego', async () => {
    mockStands = [stand('s-robot', 'Robótica', CARLOS), stand('s-arte', 'Arte', CARLOS), stand('s-otro', 'De otro', 'u-otro')];
    mockRetos = [
      { id: 'r1', standId: 's-robot', tipo: 'MINIJUEGO', minijuegoId: 'caida', puntuacionMinima: 40, limiteSegundos: null },
    ];
    await render(<MiStandScreen />);

    expect(await screen.findByText('Robótica')).toBeTruthy();
    expect(screen.getByText('Juego: Minijuego: Caída · mínimo 40 puntos')).toBeTruthy();
    expect(screen.getByText('Arte')).toBeTruthy();
    expect(screen.getAllByText('Quiz: Sin quiz')).toHaveLength(2);
    expect(screen.getByText('Juego: Sin juego')).toBeTruthy();
    expect(screen.queryByText('De otro')).toBeNull();
  });

  it('[US-17.1] ofrece añadir o editar el quiz y el juego de cada uno de sus stands', async () => {
    mockStands = [stand('s-robot', 'Robótica', CARLOS), stand('s-arte', 'Arte', CARLOS)];
    mockRetos = [
      { id: 'r1', standId: 's-robot', tipo: 'MINIJUEGO', minijuegoId: 'caida', puntuacionMinima: 40, limiteSegundos: null },
    ];
    await render(<MiStandScreen />);

    expect(await screen.findByRole('button', { name: 'Editar el juego de Robótica' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Añadir quiz a Robótica' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Añadir quiz a Arte' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Añadir juego a Arte' })).toBeTruthy();
  });
});
