import { describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Text } from 'react-native';
import BotonArcade from '../../src/components/ui/BotonArcade';
import EntradaAnimada from '../../src/components/ui/EntradaAnimada';
import TarjetaArcade from '../../src/components/ui/TarjetaArcade';
import { useReducirMovimiento } from '../../src/lib/movimiento';
import { colores } from '../../src/theme';
import {
  findContrastIssues,
  findUnlabeledInteractive,
  formatContrastIssues,
  type HostNode,
} from '../helpers/accessibilityAudit';

const auditar = () => {
  const raiz = screen.container as unknown as HostNode;
  return { etiquetas: findUnlabeledInteractive(raiz), contraste: formatContrastIssues(findContrastIssues(raiz)) };
};

describe('[Spec 18] primitivas arcade', () => {
  it('BotonArcade: rol, nombre, pulsación y contraste en cada variante', async () => {
    const onPress = jest.fn();
    await render(
      <>
        <BotonArcade texto="Empezar" onPress={onPress} />
        <BotonArcade texto="Cancelar" variante="secundario" onPress={jest.fn()} />
        <BotonArcade texto="Quitar" variante="peligro" accessibilityLabel="Quitar el reto" onPress={jest.fn()} />
        <BotonArcade texto="Ver logro" variante="acento" onPress={jest.fn()} />
      </>,
    );

    await fireEvent.press(screen.getByRole('button', { name: 'Empezar' }));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Quitar el reto' })).toBeTruthy();
    expect(auditar()).toEqual({ etiquetas: [], contraste: [] });
  });

  it('BotonArcade desactivado o cargando no responde', async () => {
    const onPress = jest.fn();
    await render(
      <>
        <BotonArcade texto="Guardar" disabled onPress={onPress} />
        <BotonArcade texto="Enviar" cargando onPress={onPress} />
      </>,
    );

    await fireEvent.press(screen.getByRole('button', { name: 'Guardar' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Enviar' }));
    expect(onPress).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Enviar' }).props.accessibilityState).toMatchObject({ busy: true });
  });

  it('EntradaAnimada y TarjetaArcade muestran a sus hijos', async () => {
    await render(
      <TarjetaArcade>
        <EntradaAnimada indice={2}>
          <Text style={{ color: colores.texto }}>Hola</Text>
        </EntradaAnimada>
      </TarjetaArcade>,
    );

    expect(screen.getByText('Hola')).toBeTruthy();
    expect(auditar()).toEqual({ etiquetas: [], contraste: [] });
  });

  it('useReducirMovimiento sigue el ajuste del sistema', async () => {
    let avisar: ((valor: boolean) => void) | null = null;
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((_evento, manejador) => {
      avisar = manejador as (valor: boolean) => void;
      return { remove: () => undefined } as ReturnType<typeof AccessibilityInfo.addEventListener>;
    });

    const { result } = await renderHook(() => useReducirMovimiento());
    await act(async () => undefined);
    expect(result.current).toBe(true);

    await act(async () => avisar?.(false));
    expect(result.current).toBe(false);
  });
});
