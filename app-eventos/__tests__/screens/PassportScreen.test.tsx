import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { PerfilActivo } from '../../src/domain/auth/authTypes';
import type { PassportSource } from '../../src/domain/gamification/passportData';
import type { PassportStamp, StandRating } from '../../src/domain/gamification/types';
import type { RankingStandsData } from '../../src/hooks/useStandRanking';
import PassportScreen from '../../src/screens/PassportScreen';

const EVENTO = 'evento-demo';
const ANA = 'u-ana';

let mockPerfil: PerfilActivo | null = null;
const mockLoad = jest.fn<(userId: string, eventoId: string) => Promise<PassportSource>>();

// Objeto estable: uno nuevo en cada render repetiría el efecto de carga sin fin.
const mockDb = {};
// Guarda el callback para simular cambios de SQLite (p. ej. tras valorar).
let mockAlCambiar: ((evento: { tableName: string }) => void) | null = null;
jest.mock('expo-sqlite', () => ({
  useSQLiteContext: () => mockDb,
  addDatabaseChangeListener: (listener: (evento: { tableName: string }) => void) => {
    mockAlCambiar = listener;
    return { remove: () => undefined };
  },
}));
jest.mock('../../src/providers/AuthProvider', () => ({ useAuth: () => ({ perfil: mockPerfil }) }));
jest.mock('../../src/providers/GamificationProvider', () => ({
  useGamification: () => ({ useCases: { submitStandRating: jest.fn() } }),
}));
// El ranking (Spec 14b, US-14b.4) se prueba aparte: aquí solo que el bloque aparece.
let mockRanking: RankingStandsData | null = null;
jest.mock('../../src/hooks/useStandRanking', () => ({ useStandRanking: () => mockRanking }));
// «Valora el evento» (US-14b.5) se prueba en ValorarEventoBloque.test.tsx.
jest.mock('../../src/components/ValorarEventoBloque', () => () => null);
// «Mi pulsera» (Spec 15) tiene sus propios tests.
jest.mock('../../src/components/TarjetaMiPulsera', () => () => null);
jest.mock('../../src/database/PassportRepository', () => ({
  PassportRepository: jest.fn().mockImplementation(() => ({ load: mockLoad })),
}));
// La cuadrícula de logros (Spec 17, US-17.6) tiene sus propios tests: aquí, sin logros.
jest.mock('../../src/hooks/useLogrosPasaporte', () => ({
  useLogrosPasaporte: () => ({ conseguidos: [], pendientes: [] }),
}));

/** `total` stands: los `sellados` primeros con sello y los `valorados` primeros valorados. */
function fuente(total: number, sellados: number, valorados: number): PassportSource {
  const stands = Array.from({ length: total }, (_, i) => ({
    id: `s${i + 1}`,
    name: `Stand ${i + 1}`,
    evento_id: EVENTO,
    deleted_at: null,
  }));
  const stamps: PassportStamp[] = stands.slice(0, sellados).map((stand) => ({
    id: `st-${stand.id}`,
    user_id: ANA,
    stand_id: stand.id,
    evento_id: EVENTO,
    scanned_at: '2026-12-05T10:30:00.000Z',
    zone_level_at_scan: null,
    applied_multiplier: 1,
    trivia_result: 'SKIPPED',
    trivia_answered_at: null,
  }));
  const ratings: StandRating[] = stands.slice(0, valorados).map((stand) => ({
    id: `r-${stand.id}`,
    user_id: ANA,
    stand_id: stand.id,
    stars: 4,
    created_at: '2026-12-05T10:35:00.000Z',
  }));
  return {
    eventoId: EVENTO,
    stands,
    stamps,
    ratings,
    achievementCodes: [],
    tramos: [],
  };
}

describe('[US-14b.1] pasaporte con datos reales', () => {
  beforeEach(() => {
    mockPerfil = {
      id: ANA,
      nombre: 'Ana',
      email: 'ana@ejemplo.com',
      rol: 'USER',
      evento: { id: EVENTO, titulo: 'Demo', rol: 'ATTENDEE' },
    };
    mockLoad.mockReset();
    mockRanking = null;
  });

  it('lee de SQLite las tarjetas del asistente, sin XP ni selector de escenarios', async () => {
    mockLoad.mockResolvedValue(fuente(3, 2, 1));
    await render(<PassportScreen />);

    expect(await screen.findByText('Stand 1')).toBeTruthy();
    expect(screen.queryByText(/XP/)).toBeNull();
    expect(mockLoad).toHaveBeenCalledWith(ANA, EVENTO);
    expect(screen.getByText('Stand 1')).toBeTruthy();
    expect(screen.getByText('Stand 2')).toBeTruthy();
    // Spec 17: el estand sin sellar también sale, bloqueado y con su nombre.
    expect(screen.getByLabelText('Sello 3 de 3, Stand 3, bloqueado')).toBeTruthy();
    expect(screen.getByText('Sin valorar')).toBeTruthy();
    expect(screen.queryByLabelText(/^Escenario /)).toBeNull();
    // [US-17.6] La sección de logros está siempre, también sin logros.
    expect(screen.getByText('Este evento aún no tiene logros')).toBeTruthy();
  });

  it('[US-14b.3] sin valoraciones la insignia está «Sin nivel»', async () => {
    mockLoad.mockResolvedValue(fuente(8, 0, 0));
    await render(<PassportScreen />);

    expect(await screen.findByText('Crítico de stands')).toBeTruthy();
    expect(screen.getByText('Sin nivel · 0 de 8 valorados · Bronce al valorar 2 más')).toBeTruthy();
  });

  it('[US-14b.3] [US-14b.7] con 3 de 8 valorados muestra Bronce y lo anuncia con texto', async () => {
    mockLoad.mockResolvedValue(fuente(8, 3, 3));
    await render(<PassportScreen />);

    expect(await screen.findByText('Bronce · 3 de 8 valorados · Plata al valorar 1 más')).toBeTruthy();
    expect(
      screen.getByLabelText('Insignia Crítico de stands: Bronce, 3 de 8 valorados, Plata al valorar 1 más'),
    ).toBeTruthy();
  });

  it('[US-14b.3] con todos valorados muestra Oro sin siguiente nivel', async () => {
    mockLoad.mockResolvedValue(fuente(8, 8, 8));
    await render(<PassportScreen />);

    expect(await screen.findByText('Oro · 8 de 8 valorados')).toBeTruthy();
  });

  it('sin stands avisa y no muestra la insignia', async () => {
    mockLoad.mockResolvedValue(fuente(0, 0, 0));
    await render(<PassportScreen />);

    expect((await screen.findAllByText('Aún no hay stands')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Crítico de stands')).toBeNull();
  });

  it('si falla la lectura muestra el error y «Reintentar» vuelve a cargar', async () => {
    mockLoad.mockRejectedValueOnce(new Error('disco')).mockResolvedValue(fuente(2, 1, 0));
    await render(<PassportScreen />);

    expect(await screen.findByText('No se pudo cargar el pasaporte.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));

    expect(await screen.findByText('Stand 1')).toBeTruthy();
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it('[US-14b.2] una tarjeta sellada y sin valorar abre el modal de valorar', async () => {
    mockLoad.mockResolvedValue(fuente(3, 2, 1));
    await render(<PassportScreen />);

    await fireEvent.press(await screen.findByTestId('passport-stamp-s2'));

    expect(screen.getByText('¿Qué te ha parecido este estand?')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Enviar' })).toBeTruthy();
    expect(screen.queryByText(/Conseguido:/)).toBeNull();
  });

  it('[US-14b.2] una tarjeta ya valorada abre la ficha de solo lectura', async () => {
    mockLoad.mockResolvedValue(fuente(3, 2, 1));
    await render(<PassportScreen />);

    await fireEvent.press(await screen.findByTestId('passport-stamp-s1'));

    expect(screen.getByText(/Conseguido:/)).toBeTruthy();
    expect(screen.queryByText(/XP/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Enviar' })).toBeNull();
  });

  it('[US-14b.1] tras valorar, la tarjeta y el total se actualizan sin reiniciar la app', async () => {
    mockLoad.mockResolvedValueOnce(fuente(3, 2, 1)).mockResolvedValue(fuente(3, 2, 2));
    await render(<PassportScreen />);
    expect(await screen.findByText('Sin valorar')).toBeTruthy();

    // Una tabla ajena al pasaporte no recarga.
    await act(async () => mockAlCambiar?.({ tableName: 'access_logs' }));
    expect(mockLoad).toHaveBeenCalledTimes(1);

    await act(async () => mockAlCambiar?.({ tableName: 'stand_ratings' }));

    await waitFor(() => expect(screen.queryByText('Sin valorar')).toBeNull());
    expect(mockLoad).toHaveBeenCalledTimes(2);
  });

  it('[US-14b.4] muestra «Stands mejor valorados» con el ranking del evento', async () => {
    mockLoad.mockResolvedValue(fuente(3, 2, 1));
    mockRanking = {
      entradas: [
        { standId: 's1', standName: 'Stand 1', position: 1, bayesianScore: 4, averageStars: 4, ratingCount: 1, stampCount: 1 },
      ],
      actualizadoAt: null,
    };
    await render(<PassportScreen />);

    expect(await screen.findByText('Stands mejor valorados')).toBeTruthy();
    expect(screen.getByText('Sin sincronizar')).toBeTruthy();
  });

  it('sin evento activo no lee SQLite y lo indica', async () => {
    mockPerfil = { id: ANA, nombre: 'Ana', email: 'ana@ejemplo.com', rol: 'USER', evento: null };
    await render(<PassportScreen />);

    expect(screen.getByText('Únete a un evento para ver tu pasaporte')).toBeTruthy();
    expect(mockLoad).not.toHaveBeenCalled();
  });
});
