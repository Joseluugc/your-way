/**
 * Estado de una partida de minijuego (Spec 13b, TASK-47). Reducer puro, sin React Native ni
 * Expo. Lo usa `MinijuegoReto`: cada montaje del componente es una partida y `finalScore` se
 * fija una sola vez.
 */
import type { HudMinijuego, MensajeDesdeJuego } from './mensajes.ts';

export type FasePartida = 'cargando' | 'jugando' | 'pausa' | 'fin' | 'error' | 'no_disponible';

export interface EstadoPartida {
  fase: FasePartida;
  ultimoHud: HudMinijuego | null;
  /** `null` = sin límite de tiempo. */
  segundosRestantes: number | null;
  /** Se fija una sola vez, al pasar a `fin`. */
  finalScore: number | null;
  /** Decide si se ofrece «Reintentar»: solo si el error llegó antes de `listo`. */
  errorAntesDeEmpezar: boolean;
}

export type AccionPartida =
  | { tipo: 'mensaje'; mensaje: MensajeDesdeJuego }
  | { tipo: 'pausar' }
  | { tipo: 'reanudar' }
  /** Un segundo de juego. */
  | { tipo: 'tick' }
  | { tipo: 'error_webview' }
  /** No llegó `listo` a tiempo. */
  | { tipo: 'timeout_carga' };

/** Tiempo máximo de espera del mensaje `listo`. */
export const TIMEOUT_CARGA_MS = 10_000;

const FASES_FINALES: readonly FasePartida[] = ['fin', 'error', 'no_disponible'];

export function esFaseFinal(fase: FasePartida): boolean {
  return FASES_FINALES.includes(fase);
}

export interface OpcionesPartida {
  /** `false` si el `juegoId` no está en el catálogo de esta versión de la app. */
  juegoDisponible: boolean;
  /** Entero mayor que 0. Sin valor = sin límite. */
  limiteSegundos?: number;
}

export function crearEstadoInicial({ juegoDisponible, limiteSegundos }: OpcionesPartida): EstadoPartida {
  if (limiteSegundos !== undefined && (!Number.isInteger(limiteSegundos) || limiteSegundos <= 0)) {
    throw new RangeError(`limiteSegundos debe ser un entero mayor que 0 (recibido: ${limiteSegundos}).`);
  }
  return {
    fase: juegoDisponible ? 'cargando' : 'no_disponible',
    ultimoHud: null,
    segundosRestantes: limiteSegundos ?? null,
    finalScore: null,
    errorAntesDeEmpezar: false,
  };
}

function terminar(estado: EstadoPartida, finalScore: number): EstadoPartida {
  return { ...estado, fase: 'fin', finalScore };
}

function fallar(estado: EstadoPartida): EstadoPartida {
  return { ...estado, fase: 'error', errorAntesDeEmpezar: estado.fase === 'cargando' };
}

function aplicarMensaje(estado: EstadoPartida, mensaje: MensajeDesdeJuego): EstadoPartida {
  switch (mensaje.tipo) {
    case 'listo':
      return estado.fase === 'cargando' ? { ...estado, fase: 'jugando' } : estado;
    case 'hud': {
      const { score, lives, level } = mensaje;
      return { ...estado, ultimoHud: { score, lives, level } };
    }
    case 'fin':
      return terminar(estado, mensaje.finalScore);
    case 'error':
      return fallar(estado);
  }
}

export function reducirPartida(estado: EstadoPartida, accion: AccionPartida): EstadoPartida {
  if (esFaseFinal(estado.fase)) return estado;

  switch (accion.tipo) {
    case 'mensaje':
      return aplicarMensaje(estado, accion.mensaje);
    case 'pausar':
      return estado.fase === 'jugando' ? { ...estado, fase: 'pausa' } : estado;
    case 'reanudar':
      return estado.fase === 'pausa' ? { ...estado, fase: 'jugando' } : estado;
    case 'tick': {
      if (estado.fase !== 'jugando' || estado.segundosRestantes === null) return estado;
      const segundosRestantes = Math.max(0, estado.segundosRestantes - 1);
      const siguiente = { ...estado, segundosRestantes };
      return segundosRestantes === 0 ? terminar(siguiente, estado.ultimoHud?.score ?? 0) : siguiente;
    }
    case 'error_webview':
      return fallar(estado);
    case 'timeout_carga':
      return estado.fase === 'cargando' ? fallar(estado) : estado;
  }
}

/** `true` solo en la transición que fija `finalScore`: es cuando se llama a `onGameOver`. */
export function acabaDeTerminar(antes: EstadoPartida, despues: EstadoPartida): boolean {
  return antes.fase !== 'fin' && despues.fase === 'fin';
}
