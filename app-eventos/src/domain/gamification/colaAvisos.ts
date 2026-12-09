/**
 * Cola del aviso flotante de recompensas (Spec 17, US-17.5): se ve un aviso cada vez y los que
 * llegan mientras tanto esperan en orden. Lógica pura, sin React Native: la usa
 * `AvisosRecompensaProvider`.
 */
import type { Recompensa } from './recompensas.ts';

/** Tiempo que se ve cada aviso antes de cerrarse solo. */
export const DURACION_AVISO_MS = 4000;

export interface AvisoRecompensa extends Recompensa {
  /** Id único en la cola: cambia aunque se repita la misma recompensa. */
  id: number;
}

export interface ColaAvisos {
  visible: AvisoRecompensa | null;
  pendientes: readonly AvisoRecompensa[];
  siguienteId: number;
}

export const COLA_VACIA: ColaAvisos = { visible: null, pendientes: [], siguienteId: 1 };

/** Añade una recompensa: se ve al momento si no hay otra en pantalla. */
export function encolarAviso(cola: ColaAvisos, recompensa: Recompensa): ColaAvisos {
  const aviso: AvisoRecompensa = { ...recompensa, id: cola.siguienteId };
  const siguienteId = cola.siguienteId + 1;
  return cola.visible === null
    ? { visible: aviso, pendientes: cola.pendientes, siguienteId }
    : { visible: cola.visible, pendientes: [...cola.pendientes, aviso], siguienteId };
}

/**
 * Cierra el aviso `id` (por tiempo o al tocarlo) y muestra el siguiente. Si `id` ya no es el
 * visible (p. ej. un temporizador que llega tarde), no cambia nada.
 */
export function cerrarAviso(cola: ColaAvisos, id: number): ColaAvisos {
  if (cola.visible?.id !== id) return cola;
  const [siguiente = null, ...resto] = cola.pendientes;
  return { visible: siguiente, pendientes: resto, siguienteId: cola.siguienteId };
}
