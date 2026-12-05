import { describe, expect, it } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import RankingStands from '../../src/components/RankingStands';
import type { StandRankingEntry } from '../../src/domain/gamification/ports';
import { findContrastIssues, findUnlabeledInteractive, type HostNode } from '../helpers/accessibilityAudit';

const entrada = (position: number, standName: string, averageStars: number | null, ratingCount: number): StandRankingEntry => ({
  standId: `s${position}`,
  standName,
  position,
  bayesianScore: averageStars ?? 0,
  averageStars,
  ratingCount,
  stampCount: 0,
});

const CINCO = [
  entrada(1, 'Robótica', 4.6, 12),
  entrada(2, 'Café', 4.33, 3),
  entrada(3, 'Arte', 4, 1),
  entrada(4, 'Diseño', 3.5, 2),
  entrada(5, 'Nuevo', null, 0),
];

describe('[US-14b.4] bloque «Stands mejor valorados»', () => {
  it('muestra los 3 primeros con posición, nombre, media y valoraciones', async () => {
    await render(<RankingStands entradas={CINCO} actualizadoAt={null} />);

    expect(screen.getByText('Stands mejor valorados')).toBeTruthy();
    expect(screen.getByText('Robótica')).toBeTruthy();
    expect(screen.getByText('★ 4,6')).toBeTruthy();
    expect(screen.getByText('12 valoraciones')).toBeTruthy();
    expect(screen.getByText('1 valoración')).toBeTruthy();
    expect(screen.getByLabelText('Posición 2, Café, media 4,3 de 5, 3 valoraciones')).toBeTruthy();
    expect(screen.queryByText('Diseño')).toBeNull();
    expect(screen.queryByText('Nuevo')).toBeNull();
  });

  it('«Ver todos» abre la lista completa, con «—» en un stand sin valoraciones', async () => {
    await render(<RankingStands entradas={CINCO} actualizadoAt={null} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Ver todos' }));

    expect(screen.getByText('Ranking de stands')).toBeTruthy();
    expect(screen.getByText('Diseño')).toBeTruthy();
    expect(screen.getByText('Nuevo')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByLabelText('Posición 5, Nuevo, sin valoraciones')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByText('Ranking de stands')).toBeNull();
  });

  it('el pie muestra «Sin sincronizar» o la hora de la última bajada', async () => {
    const vista = await render(<RankingStands entradas={CINCO} actualizadoAt={null} />);
    expect(screen.getByText('Sin sincronizar')).toBeTruthy();

    await vista.rerender(<RankingStands entradas={CINCO} actualizadoAt={new Date(2026, 11, 5, 18, 5).toISOString()} />);
    expect(screen.getByText('Actualizado a las 18:05')).toBeTruthy();
  });

  it('sin stands no se pinta', async () => {
    await render(<RankingStands entradas={[]} actualizadoAt={null} />);

    expect(screen.queryByText('Stands mejor valorados')).toBeNull();
  });

  it('[US-06.3] pasa la auditoría de etiquetas y contraste, también con la lista completa', async () => {
    await render(<RankingStands entradas={CINCO} actualizadoAt={null} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Ver todos' }));

    const raiz = screen.container as unknown as HostNode;
    expect(findUnlabeledInteractive(raiz)).toEqual([]);
    expect(findContrastIssues(raiz)).toEqual([]);
  });
});
