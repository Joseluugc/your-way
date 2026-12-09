import { describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import EditorReto from '../../src/components/retos/EditorReto';
import type { RetoStand, TipoReto } from '../../src/domain/retos/reto';
import {
  findContrastIssues,
  findUnlabeledInteractive,
  formatContrastIssues,
  type HostNode,
} from '../helpers/accessibilityAudit';

const CUESTIONARIO: RetoStand = {
  id: 'r1',
  standId: 's1',
  tipo: 'CUESTIONARIO',
  preguntas: [{ enunciado: '¿Capital de Francia?', opciones: ['Roma', 'París'], correcta: 1 }],
  aciertosMinimos: 1,
  segundosPorPregunta: null,
};

function props(reto: RetoStand | null = null, tipo: TipoReto = reto?.tipo ?? 'CUESTIONARIO') {
  return {
    standId: 's1',
    tipo,
    reto,
    onGuardar: jest.fn(async (_reto: RetoStand) => undefined),
    onQuitar: jest.fn(async () => undefined),
    onCancelar: jest.fn(),
  };
}

describe('[US-13.2] editor del reto', () => {
  it('crea un cuestionario: escribe, marca la correcta y guarda', async () => {
    const p = props();
    await render(<EditorReto {...p} />);

    await fireEvent.changeText(screen.getByLabelText('Enunciado de la pregunta 1'), '¿2 + 2?');
    await fireEvent.changeText(screen.getByLabelText('Opción A de la pregunta 1'), '3');
    await fireEvent.changeText(screen.getByLabelText('Opción B de la pregunta 1'), '4');
    await fireEvent.press(screen.getByRole('radio', { name: 'Marcar la opción B de la pregunta 1 como correcta' }));
    await fireEvent.changeText(screen.getByLabelText('Segundos por pregunta (5–120, vacío: sin límite)'), '30');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar reto' }));

    expect(p.onGuardar).toHaveBeenCalledTimes(1);
    const guardado = p.onGuardar.mock.calls[0]?.[0];
    expect(guardado).toMatchObject({
      standId: 's1',
      tipo: 'CUESTIONARIO',
      preguntas: [{ enunciado: '¿2 + 2?', opciones: ['3', '4'], correcta: 1 }],
      aciertosMinimos: 1,
      segundosPorPregunta: 30,
    });
    expect(typeof guardado?.id).toBe('string');
  });

  it('muestra el error de validarReto y no guarda', async () => {
    const p = props();
    await render(<EditorReto {...p} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Guardar reto' }));

    expect(screen.getByText('Cada pregunta necesita un enunciado de 1 a 200 caracteres.')).toBeTruthy();
    expect(p.onGuardar).not.toHaveBeenCalled();
  });

  it('[US-17.1] «Añadir juego» abre el editor de minijuego sin elegir tipo', async () => {
    const p = props(null, 'MINIJUEGO');
    await render(<EditorReto {...p} />);

    expect(screen.getByText('Nuevo juego')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Cuestionario' })).toBeNull();
    await fireEvent.press(screen.getByRole('radio', { name: 'Caída' }));
    await fireEvent.changeText(screen.getByLabelText('Puntuación mínima'), '40');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar reto' }));

    expect(p.onGuardar).toHaveBeenCalledWith({
      id: expect.any(String),
      standId: 's1',
      tipo: 'MINIJUEGO',
      minijuegoId: 'caida',
      puntuacionMinima: 40,
      limiteSegundos: null,
    });
  });

  it('muestra el error al guardar (p. ej. del repositorio)', async () => {
    const p = props(CUESTIONARIO);
    p.onGuardar.mockRejectedValueOnce(new Error('Este stand ya tiene un reto de este tipo.'));
    await render(<EditorReto {...p} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Guardar reto' }));

    expect(await screen.findByText('Este stand ya tiene un reto de este tipo.')).toBeTruthy();
  });

  it('quitar el reto pide confirmación', async () => {
    const p = props(CUESTIONARIO);
    await render(<EditorReto {...p} />);

    expect(screen.getByText('Editar quiz')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Quitar quiz' }));
    expect(p.onQuitar).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Sí, quitar el reto' }));

    expect(p.onQuitar).toHaveBeenCalledTimes(1);
  });

  it('un stand sin reto no ofrece quitarlo', async () => {
    await render(<EditorReto {...props()} />);

    expect(screen.queryByRole('button', { name: 'Quitar quiz' })).toBeNull();
  });

  it('añade preguntas y opciones hasta los límites', async () => {
    await render(<EditorReto {...props()} />);

    await fireEvent.press(screen.getByRole('button', { name: 'Añadir una opción a la pregunta 1' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Añadir una opción a la pregunta 1' }));
    expect(screen.getByLabelText('Opción D de la pregunta 1')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Añadir una opción a la pregunta 1' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Añadir pregunta' }));
    expect(screen.getByLabelText('Enunciado de la pregunta 2')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Quitar la pregunta 2' }));
    expect(screen.queryByLabelText('Enunciado de la pregunta 2')).toBeNull();
  });

  it('todos los controles tienen etiqueta y contraste suficiente', async () => {
    await render(<EditorReto {...props(CUESTIONARIO)} />);
    const raiz = screen.container as unknown as HostNode;

    expect(findUnlabeledInteractive(raiz)).toEqual([]);
    expect(formatContrastIssues(findContrastIssues(raiz))).toEqual([]);
  });
});
