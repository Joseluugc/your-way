import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import SelectorExpositor from '../../src/components/SelectorExpositor';
import type { MiembroEvento } from '../../src/domain/eventos/membresia';
import {
  findContrastIssues,
  findUnlabeledInteractive,
  formatContrastIssues,
  type HostNode,
} from '../helpers/accessibilityAudit';

const CARLOS: MiembroEvento = { userId: 'u-carlos', nombre: 'Carlos', rol: 'EXHIBITOR', email: 'c@ejemplo.com' };
const LAURA: MiembroEvento = { userId: 'u-laura', nombre: 'Laura', rol: 'EXHIBITOR', email: 'l@ejemplo.com' };

function props(extra: Partial<Parameters<typeof SelectorExpositor>[0]> = {}) {
  return {
    conectado: true,
    cargando: false,
    error: null,
    expositores: [CARLOS, LAURA],
    valor: null,
    onCambiar: jest.fn(),
    onReintentar: jest.fn(),
    ...extra,
  };
}

describe('[US-13.1] selector del expositor del stand', () => {
  it('ofrece «Sin expositor» y los EXHIBITOR, con el elegido marcado', async () => {
    await render(<SelectorExpositor {...props({ valor: LAURA.userId })} />);

    expect(screen.getByRole('radio', { name: 'Sin expositor' }).props.accessibilityState).toEqual({ checked: false });
    expect(screen.getByRole('radio', { name: 'Carlos' }).props.accessibilityState).toEqual({ checked: false });
    expect(screen.getByRole('radio', { name: 'Laura' }).props.accessibilityState).toEqual({ checked: true });
    expect(screen.queryByPlaceholderText(/UUID/)).toBeNull();
  });

  it('elegir un expositor o «Sin expositor» avisa con el miembro o null', async () => {
    const p = props({ valor: LAURA.userId });
    await render(<SelectorExpositor {...p} />);

    await fireEvent.press(screen.getByRole('radio', { name: 'Carlos' }));
    await fireEvent.press(screen.getByRole('radio', { name: 'Sin expositor' }));

    expect(p.onCambiar).toHaveBeenNthCalledWith(1, CARLOS);
    expect(p.onCambiar).toHaveBeenNthCalledWith(2, null);
  });

  it('sin red muestra el expositor actual y no deja cambiarlo', async () => {
    await render(<SelectorExpositor {...props({ conectado: false, expositores: [], valor: CARLOS.userId })} />);

    expect(screen.getByText('Expositor: Expositor asignado')).toBeTruthy();
    expect(screen.getByText('Necesitas conexión para cambiar el expositor')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('si falla la carga ofrece reintentar', async () => {
    const p = props({ error: 'No se pudo completar la operación. Inténtalo de nuevo.' });
    await render(<SelectorExpositor {...p} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar la carga de expositores' }));

    expect(p.onReintentar).toHaveBeenCalledTimes(1);
  });

  it('avisa si el expositor actual ya no es EXHIBITOR del evento', async () => {
    await render(<SelectorExpositor {...props({ valor: 'u-antiguo' })} />);

    expect(screen.getByText('El expositor actual ya no es expositor del evento.')).toBeTruthy();
  });

  it('todos los controles tienen etiqueta y contraste suficiente', async () => {
    await render(<SelectorExpositor {...props()} />);
    const raiz = screen.container as unknown as HostNode;

    expect(findUnlabeledInteractive(raiz)).toEqual([]);
    expect(formatContrastIssues(findContrastIssues(raiz))).toEqual([]);
  });
});
