import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import type { StandRankingEntry } from '../../src/domain/gamification/ports';
import { useStandRanking } from '../../src/hooks/useStandRanking';

const EVENTO = 'evento-demo';

const entrada = (standName: string, averageStars: number | null, ratingCount: number): StandRankingEntry => ({
  standId: `s-${standName}`,
  standName,
  position: 1,
  bayesianScore: averageStars ?? 0,
  averageStars,
  ratingCount,
  stampCount: 1,
});

let mockPerfil: PerfilActivo | null = null;
const mockGetStandRanking = jest.fn<(eventoId: string) => Promise<StandRankingEntry[]>>();
const mockGetLastUpdatedAt = jest.fn<(eventoId: string) => Promise<string | null>>();
// Objeto estable, como el del provider real (`useMemo`).
const mockRanking = { getStandRanking: mockGetStandRanking, getLastUpdatedAt: mockGetLastUpdatedAt };

// Guarda el callback para simular cambios de SQLite (p. ej. tras valorar).
let mockAlCambiar: ((evento: { tableName: string }) => void) | null = null;
jest.mock('expo-sqlite', () => ({
  addDatabaseChangeListener: (listener: (evento: { tableName: string }) => void) => {
    mockAlCambiar = listener;
    return { remove: () => undefined };
  },
}));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
jest.mock('../../src/providers/GamificationProvider', () => ({ useGamification: () => ({ ranking: mockRanking }) }));

describe('[US-14b.4] useStandRanking', () => {
  beforeEach(() => {
    mockPerfil = {
      id: 'u-ana',
      nombre: 'Ana',
      email: 'ana@ejemplo.com',
      rol: 'USER',
      evento: { id: EVENTO, titulo: 'Demo', rol: 'ATTENDEE' },
    };
    mockGetStandRanking.mockReset();
    mockGetLastUpdatedAt.mockReset().mockResolvedValue(null);
  });

  it('una valoración propia aún sin subir cuenta en el ranking al momento', async () => {
    mockGetStandRanking
      .mockResolvedValueOnce([entrada('Café', null, 0)])
      .mockResolvedValue([entrada('Café', 5, 1)]);
    const { result } = await renderHook(() => useStandRanking());
    await waitFor(() => expect(result.current?.entradas[0].ratingCount).toBe(0));
    expect(mockGetStandRanking).toHaveBeenCalledWith(EVENTO);

    // Una tabla ajena al ranking no recarga.
    await act(async () => mockAlCambiar?.({ tableName: 'access_logs' }));
    expect(mockGetStandRanking).toHaveBeenCalledTimes(1);

    // Valorar escribe en stand_ratings: se vuelve a leer y se ve la valoración nueva.
    await act(async () => mockAlCambiar?.({ tableName: 'stand_ratings' }));

    await waitFor(() => expect(result.current?.entradas[0]).toMatchObject({ averageStars: 5, ratingCount: 1 }));
    expect(mockGetStandRanking).toHaveBeenCalledTimes(2);
  });

  it('sin evento activo no lee el ranking', async () => {
    mockPerfil = { id: 'u-ana', nombre: 'Ana', email: 'ana@ejemplo.com', rol: 'USER', evento: null };
    const { result } = await renderHook(() => useStandRanking());

    expect(result.current).toBeNull();
    expect(mockGetStandRanking).not.toHaveBeenCalled();
  });

  it('[US-14b.6] el Resumen pasa su evento: el ADMIN no es miembro', async () => {
    mockPerfil = { id: 'admin-1', nombre: 'Irene', email: 'i@t.com', rol: 'ADMIN', evento: null };
    mockGetStandRanking.mockResolvedValue([entrada('Café', 4, 2)]);
    const { result } = await renderHook(() => useStandRanking('evento-irene'));

    await waitFor(() => expect(result.current?.entradas).toHaveLength(1));
    expect(mockGetStandRanking).toHaveBeenCalledWith('evento-irene');
  });

  it('[US-14b.6] con evento null no lee el ranking aunque el perfil tenga evento', async () => {
    const { result } = await renderHook(() => useStandRanking(null));

    expect(result.current).toBeNull();
    expect(mockGetStandRanking).not.toHaveBeenCalled();
  });
});
