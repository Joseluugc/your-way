import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Text } from 'react-native';
import { createEventBus } from '../../src/domain/events/eventBus';
import type { GamificationEventMap } from '../../src/domain/gamification/events';
import { colores } from '../../src/theme';
import { AvisosRecompensaProvider } from '../../src/providers/AvisosRecompensaProvider';
import {
  findContrastIssues,
  findUnlabeledInteractive,
  formatContrastIssues,
  type HostNode,
} from '../helpers/accessibilityAudit';

// Spec 17 (US-17.5): aviso flotante al conseguir un sello, un logro o un nivel de la insignia.
const mockBus = createEventBus<GamificationEventMap>();
jest.mock('../../src/providers/GamificationProvider', () => ({
  useGamification: () => ({ bus: mockBus }),
}));

const publicar = (tipo: 'SELLO' | 'LOGRO', titulo: string, detalle: string) =>
  act(async () => {
    mockBus.publish('RecompensaConseguida', { v: 1, tipo, titulo, detalle, at: '2026-12-08T10:00:00.000Z' });
  });

describe('[US-17.5] aviso flotante de recompensas', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('muestra el sello, encadena el logro y se cierra solo a los 4 s', async () => {
    await render(
      <AvisosRecompensaProvider>
        <Text style={{ color: colores.texto }}>Contenido</Text>
      </AvisosRecompensaProvider>,
    );
    expect(screen.getByText('Contenido')).toBeTruthy();
    expect(screen.queryByTestId('aviso-recompensa')).toBeNull();

    await publicar('SELLO', 'Sello conseguido', 'Tech Solutions');
    await publicar('LOGRO', 'Logro desbloqueado', 'Primer contacto');

    expect(screen.getByText('Sello conseguido')).toBeTruthy();
    expect(screen.getByText('Tech Solutions')).toBeTruthy();
    expect(screen.queryByText('Primer contacto')).toBeNull();
    const raiz = screen.container as unknown as HostNode;
    expect(findUnlabeledInteractive(raiz)).toEqual([]);
    expect(formatContrastIssues(findContrastIssues(raiz))).toEqual([]);

    await act(async () => {
      jest.advanceTimersByTime(4000);
    });
    expect(screen.getByText('Primer contacto')).toBeTruthy();
    expect(screen.queryByText('Tech Solutions')).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(4000);
    });
    expect(screen.queryByTestId('aviso-recompensa')).toBeNull();
  });

  it('se cierra al tocarlo', async () => {
    await render(
      <AvisosRecompensaProvider>
        <Text style={{ color: colores.texto }}>Contenido</Text>
      </AvisosRecompensaProvider>,
    );
    await publicar('LOGRO', 'Logro desbloqueado', 'Curioso');

    await fireEvent.press(screen.getByRole('alert', { name: 'Logro desbloqueado: Curioso. Toca para cerrar.' }));
    expect(screen.queryByTestId('aviso-recompensa')).toBeNull();
  });
});
