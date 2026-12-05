/**
 * Entrada de un minijuego alimentada por los mensajes del puente con React Native (Spec 13b).
 * Sustituye a `createInput()` de `engine/input.ts`, que escucha el teclado de `window`, con la
 * misma semántica: `isDown` mientras la tecla sigue pulsada, `wasPressed` desde el paso anterior
 * y `endStep` limpia las pulsaciones al final de cada paso de simulación.
 */
import type { InputController } from "../engine/input";

export interface EntradaPuente extends InputController {
  /** Aplica una pulsación (`pulsada = true`) o una suelta de un botón táctil. */
  aplicar(code: string, pulsada: boolean): void;
  /** Suelta todas las teclas. Se llama al pausar para que ninguna quede pulsada al reanudar. */
  liberarTodas(): void;
}

export function crearEntradaPuente(): EntradaPuente {
  const down = new Set<string>();
  const pressed = new Set<string>();

  const liberarTodas = () => {
    down.clear();
    pressed.clear();
  };

  return {
    isDown: (code) => down.has(code),
    wasPressed: (code) => pressed.has(code),
    endStep: () => pressed.clear(),
    dispose: liberarTodas,
    liberarTodas,
    aplicar(code, pulsada) {
      if (!pulsada) {
        down.delete(code);
        return;
      }
      // Igual que `e.repeat` en input.ts: una tecla ya pulsada no vuelve a contar como pulsación.
      if (down.has(code)) return;
      down.add(code);
      pressed.add(code);
    },
  };
}
