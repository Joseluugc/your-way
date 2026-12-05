import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, StyleSheet } from 'react-native';
import SelectorEstrellas from '../../src/components/SelectorEstrellas';

describe('[US-14b.7] SelectorEstrellas', () => {
  let announce: jest.SpiedFunction<typeof AccessibilityInfo.announceForAccessibility>;

  beforeEach(() => {
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
  });

  it('tiene 5 botones de al menos 44 pt con «1 estrella» … «5 estrellas»', async () => {
    await render(<SelectorEstrellas valor={null} onCambiar={() => undefined} />);

    const etiquetas = ['1 estrella', '2 estrellas', '3 estrellas', '4 estrellas', '5 estrellas'];
    for (const etiqueta of etiquetas) {
      const boton = screen.getByRole('button', { name: etiqueta });
      const estilo = StyleSheet.flatten(boton.props.style) as { minWidth: number; minHeight: number };
      expect(estilo.minWidth).toBeGreaterThanOrEqual(44);
      expect(estilo.minHeight).toBeGreaterThanOrEqual(44);
    }
    expect(screen.getByText('Elige de 1 a 5 estrellas')).toBeTruthy();
  });

  it('al pulsar una estrella la elige y anuncia la nota con texto', async () => {
    const onCambiar = jest.fn();
    await render(<SelectorEstrellas valor={null} onCambiar={onCambiar} />);

    await fireEvent.press(screen.getByRole('button', { name: '4 estrellas' }));

    expect(onCambiar).toHaveBeenCalledWith(4);
    expect(announce).toHaveBeenCalledWith('4 de 5 estrellas');
  });

  it('marca como seleccionada solo la estrella elegida y escribe «4 de 5 estrellas»', async () => {
    await render(<SelectorEstrellas valor={4} onCambiar={() => undefined} />);

    expect(screen.getByRole('button', { name: '4 estrellas' }).props.accessibilityState.selected).toBe(true);
    expect(screen.getByRole('button', { name: '3 estrellas' }).props.accessibilityState.selected).toBe(false);
    expect(screen.getByText('4 de 5 estrellas')).toBeTruthy();
  });

  it('desactivado no cambia la nota', async () => {
    const onCambiar = jest.fn();
    await render(<SelectorEstrellas valor={null} onCambiar={onCambiar} desactivado />);

    await fireEvent.press(screen.getByRole('button', { name: '2 estrellas' }));

    expect(onCambiar).not.toHaveBeenCalled();
  });
});
