import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import PassportLogros from '../../src/components/logros/PassportLogros';
import type { EventAchievement } from '../../src/domain/gamification/logrosEvento';
import {
  findContrastIssues,
  findUnlabeledInteractive,
  formatContrastIssues,
  type HostNode,
} from '../helpers/accessibilityAudit';

const logro = (id: string, nombre: string, origen: 'stand' | 'sala', descripcion: string | null = null): EventAchievement => ({
  id,
  evento_id: 'e1',
  stand_id: origen === 'stand' ? 's1' : null,
  zone_id: origen === 'sala' ? 'z1' : null,
  nombre,
  descripcion,
});

describe('[US-17.6] logros del pasaporte en cuadrícula', () => {
  it('muestra los conseguidos y los bloqueados con 🔒 y su pista', async () => {
    await render(
      <PassportLogros
        logros={{
          conseguidos: [{ ...logro('l1', 'Curioso', 'stand'), unlocked_at: '2026-12-08T10:00:00.000Z' }],
          pendientes: [logro('l2', 'Explorador', 'sala', 'Visita la sala principal'), logro('l3', 'Fan', 'stand')],
        }}
      />,
    );

    expect(screen.getByRole('header', { name: 'Logros 1 de 3' })).toBeTruthy();
    expect(screen.getAllByTestId('logro-conseguido')).toHaveLength(1);
    expect(screen.getAllByTestId('logro-bloqueado')).toHaveLength(2);
    expect(screen.getAllByText('🔒')).toHaveLength(2);
    expect(screen.getByLabelText('Curioso, conseguido.')).toBeTruthy();
    expect(screen.getByLabelText('Explorador, bloqueado. Visita la sala principal. Entra en la sala.')).toBeTruthy();
    expect(screen.getByLabelText('Fan, bloqueado. Sella su stand.')).toBeTruthy();

    const raiz = screen.container as unknown as HostNode;
    expect(findUnlabeledInteractive(raiz)).toEqual([]);
    expect(formatContrastIssues(findContrastIssues(raiz))).toEqual([]);
  });

  it('sin logros en el evento lo dice en vez de ocultar la sección', async () => {
    await render(<PassportLogros logros={{ conseguidos: [], pendientes: [] }} />);

    expect(screen.getByRole('header', { name: 'Logros' })).toBeTruthy();
    expect(screen.getByText('Este evento aún no tiene logros')).toBeTruthy();
  });
});
