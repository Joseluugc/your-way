import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement, Ref } from 'react';
import MinijuegoReto from '../../src/components/minijuegos/MinijuegoReto';
import type { MensajeDesdeJuego, MensajeHaciaJuego } from '../../src/domain/minijuegos/mensajes';
import { findUnlabeledInteractive, type HostNode } from '../helpers/accessibilityAudit';

interface PropsWebViewSimulada {
  testID?: string;
  onMessage?: (evento: { nativeEvent: { data: string } }) => void;
}

const mockInjectJavaScript = jest.fn<(script: string) => void>();
let mockUltimasProps: PropsWebViewSimulada = {};

// La WebView real necesita el módulo nativo: se simula guardando sus props y su `injectJavaScript`.
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const WebView = React.forwardRef(function WebViewSimulada(
    props: PropsWebViewSimulada,
    ref: Ref<{ injectJavaScript: (script: string) => void }>,
  ): ReactElement {
    mockUltimasProps = props;
    React.useImperativeHandle(ref, () => ({ injectJavaScript: mockInjectJavaScript }));
    return React.createElement(View, { testID: props.testID });
  });
  return { __esModule: true, WebView, default: WebView };
});

async function desdeJuego(mensaje: MensajeDesdeJuego) {
  await act(async () => {
    mockUltimasProps.onMessage?.({ nativeEvent: { data: JSON.stringify(mensaje) } });
  });
}

async function avanzar(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

/** Script que inyecta el componente para un mensaje hacia el juego. */
const scriptDe = (mensaje: MensajeHaciaJuego) => expect.stringContaining(JSON.stringify(JSON.stringify(mensaje)));

async function montar(props: Partial<Parameters<typeof MinijuegoReto>[0]> = {}) {
  const onGameOver = jest.fn<(finalScore: number) => void>();
  const onSalir = jest.fn<() => void>();
  await render(<MinijuegoReto juegoId="caida" onGameOver={onGameOver} onSalir={onSalir} {...props} />);
  return { onGameOver, onSalir };
}

describe('[TASK-47] MinijuegoReto', () => {
  beforeEach(() => {
    mockInjectJavaScript.mockClear();
    mockUltimasProps = {};
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('llama a onGameOver una sola vez aunque el juego envíe fin varias veces', async () => {
    const { onGameOver } = await montar();
    await desdeJuego({ tipo: 'listo' });
    await desdeJuego({ tipo: 'fin', finalScore: 120 });
    await desdeJuego({ tipo: 'fin', finalScore: 999 });

    expect(onGameOver).toHaveBeenCalledTimes(1);
    expect(onGameOver).toHaveBeenCalledWith(120);
    expect(screen.getByText('Partida terminada')).toBeTruthy();
    expect(screen.queryByText('Jugar otra vez')).toBeNull();
  });

  it('con un juego desconocido muestra «no disponible» sin WebView ni onGameOver', async () => {
    const { onGameOver, onSalir } = await montar({ juegoId: 'ranaria' });

    expect(screen.getByText('Este reto necesita una versión más reciente de la app.')).toBeTruthy();
    expect(screen.queryByTestId('minijuego-webview')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Salir' }));
    expect(onSalir).toHaveBeenCalledTimes(1);
    expect(onGameOver).not.toHaveBeenCalled();
  });

  it('un botón táctil inyecta la tecla pulsada y soltada', async () => {
    await montar();
    await desdeJuego({ tipo: 'listo' });

    await fireEvent(screen.getByTestId('control-izquierda'), 'pressIn');
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(scriptDe({ tipo: 'tecla', code: 'ArrowLeft', pulsada: true }));

    await fireEvent(screen.getByTestId('control-izquierda'), 'pressOut');
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(scriptDe({ tipo: 'tecla', code: 'ArrowLeft', pulsada: false }));

    await fireEvent(screen.getByTestId('control-soltar'), 'pressIn');
    expect(mockInjectJavaScript).toHaveBeenLastCalledWith(scriptDe({ tipo: 'tecla', code: 'Space', pulsada: true }));
  });

  it('no envía pulsaciones antes de que el juego esté listo', async () => {
    await montar();
    await fireEvent(screen.getByTestId('control-izquierda'), 'pressIn');
    expect(mockInjectJavaScript).not.toHaveBeenCalled();
  });

  it('serpentina muestra la cruceta de cuatro direcciones', async () => {
    await montar({ juegoId: 'serpentina' });
    for (const nombre of ['Arriba', 'Abajo', 'Izquierda', 'Derecha']) {
      expect(screen.getByRole('button', { name: nombre })).toBeTruthy();
    }
  });

  it('al agotarse el tiempo termina con la puntuación del último HUD', async () => {
    jest.useFakeTimers();
    const { onGameOver } = await montar({ configuracion: { limiteSegundos: 2 } });
    await desdeJuego({ tipo: 'listo' });
    await desdeJuego({ tipo: 'hud', score: 35, lives: null, level: 1 });
    expect(screen.getByText('0:02')).toBeTruthy();

    await avanzar(1000);
    await avanzar(1000);
    expect(onGameOver).toHaveBeenCalledTimes(1);
    expect(onGameOver).toHaveBeenCalledWith(35);
  });

  it('[US-13.4] onListo avisa una sola vez, cuando el juego empieza (no al cargar)', async () => {
    const onListo = jest.fn<() => void>();
    await montar({ onListo });
    expect(onListo).not.toHaveBeenCalled();

    await desdeJuego({ tipo: 'listo' });
    await desdeJuego({ tipo: 'listo' });
    await desdeJuego({ tipo: 'fin', finalScore: 10 });

    expect(onListo).toHaveBeenCalledTimes(1);
  });

  it('[US-13.4] si el juego no llega a estar listo, onListo no se llama', async () => {
    jest.useFakeTimers();
    const onListo = jest.fn<() => void>();
    await montar({ onListo });
    await avanzar(10_000);

    expect(onListo).not.toHaveBeenCalled();
  });

  it('si el juego no carga a tiempo ofrece Reintentar y Salir', async () => {
    jest.useFakeTimers();
    const { onGameOver } = await montar();
    await avanzar(10_000);

    // Un «Salir» en la cabecera y otro en la capa de error.
    expect(screen.getAllByRole('button', { name: 'Salir' })).toHaveLength(2);
    await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
    expect(screen.getByText('Cargando el juego…')).toBeTruthy();
    expect(onGameOver).not.toHaveBeenCalled();
  });

  it('un error a mitad de partida solo ofrece Salir', async () => {
    await montar();
    await desdeJuego({ tipo: 'listo' });
    await desdeJuego({ tipo: 'error', mensaje: 'fallo' });

    expect(screen.getByText('No se pudo ejecutar el juego')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
  });

  it('todos los controles interactivos tienen etiqueta accesible', async () => {
    await montar();
    await desdeJuego({ tipo: 'listo' });
    expect(findUnlabeledInteractive(screen.container as unknown as HostNode)).toEqual([]);
  });
});
