import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import ValoracionEventoResumen from '../../src/components/ValoracionEventoResumen';
import { resumirValoracionesEvento } from '../../src/domain/gamification/resumenValoracionEvento';
import type { EventRating } from '../../src/domain/gamification/ports';
import { findContrastIssues, findUnlabeledInteractive, type HostNode } from '../helpers/accessibilityAudit';

const valoracion = (id: string, stars: EventRating['stars'], comment: string | null, hora: number): EventRating => ({
  id,
  evento_id: 'ev-1',
  user_id: `u-${id}`,
  stars,
  comment,
  created_at: new Date(2026, 11, 5, hora, 0).toISOString(),
});

const ACTUALIZADO = new Date(2026, 11, 5, 20, 15).toISOString();

describe('[US-14b.6] ValoracionEventoResumen', () => {
  it('sin valoraciones muestra «Aún no hay valoraciones» y la hora', async () => {
    await render(<ValoracionEventoResumen datos={{ resumen: resumirValoracionesEvento([]), actualizadoAt: ACTUALIZADO }} />);

    expect(screen.getByText('Aún no hay valoraciones')).toBeTruthy();
    expect(screen.getByText('Actualizado a las 20:15')).toBeTruthy();
  });

  it('muestra la media con un decimal, el número y los comentarios del más reciente al más antiguo', async () => {
    const resumen = resumirValoracionesEvento([
      valoracion('a', 4, 'Muy bien organizado', 10),
      valoracion('b', 5, null, 11),
      valoracion('c', 3, 'Faltaban sillas', 18),
    ]);
    await render(<ValoracionEventoResumen datos={{ resumen, actualizadoAt: null }} />);

    expect(screen.getByLabelText('Media 4,0 de 5, 3 valoraciones')).toBeTruthy();
    const comentarios = screen.getAllByText(/^(Muy bien organizado|Faltaban sillas)$/).map((n) => n.props.children);
    expect(comentarios).toEqual(['Faltaban sillas', 'Muy bien organizado']);
    expect(screen.getByLabelText('3 de 5 estrellas. Faltaban sillas. 05/12/2026 18:00')).toBeTruthy();
    expect(screen.getByText('Sin sincronizar')).toBeTruthy();
  });

  it('[US-06.3] pasa la auditoría de etiquetas y contraste', async () => {
    const resumen = resumirValoracionesEvento([valoracion('a', 4, 'Bien', 10)]);
    await render(<ValoracionEventoResumen datos={{ resumen, actualizadoAt: ACTUALIZADO }} />);

    const raiz = screen.container as unknown as HostNode;
    expect(findUnlabeledInteractive(raiz)).toEqual([]);
    expect(findContrastIssues(raiz)).toEqual([]);
  });
});
