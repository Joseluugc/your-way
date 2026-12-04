/**
 * Catálogo de minijuegos del reto (Spec 13b, TASK-47). Lógica pura, sin React Native ni Expo.
 *
 * Los ids son un contrato persistente: la Spec 13 los guarda en la base de datos como el
 * juego del reto de un stand. No se renombran nunca.
 */

/** Ids de los juegos incluidos en esta versión de la app. */
export type IdMinijuego = 'serpentina' | 'caida';

/** Teclas (`KeyboardEvent.code`) que los botones táctiles pueden enviar a un juego. */
export const CODIGOS_TECLA = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'] as const;

export type CodigoTecla = (typeof CODIGOS_TECLA)[number];

export function esCodigoTecla(valor: unknown): valor is CodigoTecla {
  return typeof valor === 'string' && (CODIGOS_TECLA as readonly string[]).includes(valor);
}

export interface ControlMinijuego {
  /** Único dentro del juego. */
  id: string;
  /** Texto o símbolo del botón. */
  etiqueta: string;
  /** `accessibilityLabel` del botón, en español. */
  accesibilidad: string;
  tecla: CodigoTecla;
  /** Lado de la pantalla donde se coloca el botón. */
  zona: 'izquierda' | 'derecha';
}

export interface MinijuegoMeta {
  id: IdMinijuego;
  titulo: string;
  descripcion: string;
  controles: readonly ControlMinijuego[];
}

export const MINIJUEGOS: readonly MinijuegoMeta[] = [
  {
    id: 'serpentina',
    titulo: 'Serpentina',
    descripcion: 'Crece sin morder tu propia cola. Cada bocado alarga la serpiente y la hace más rápida.',
    controles: [
      { id: 'arriba', etiqueta: '▲', accesibilidad: 'Arriba', tecla: 'ArrowUp', zona: 'izquierda' },
      { id: 'izquierda', etiqueta: '◀', accesibilidad: 'Izquierda', tecla: 'ArrowLeft', zona: 'izquierda' },
      { id: 'derecha', etiqueta: '▶', accesibilidad: 'Derecha', tecla: 'ArrowRight', zona: 'izquierda' },
      { id: 'abajo', etiqueta: '▼', accesibilidad: 'Abajo', tecla: 'ArrowDown', zona: 'izquierda' },
    ],
  },
  {
    id: 'caida',
    titulo: 'Caída',
    descripcion: 'Encaja las piezas y limpia líneas antes de que el techo te aplaste.',
    controles: [
      { id: 'izquierda', etiqueta: '◀', accesibilidad: 'Mover a la izquierda', tecla: 'ArrowLeft', zona: 'izquierda' },
      { id: 'abajo', etiqueta: '▼', accesibilidad: 'Bajar más rápido', tecla: 'ArrowDown', zona: 'izquierda' },
      { id: 'derecha', etiqueta: '▶', accesibilidad: 'Mover a la derecha', tecla: 'ArrowRight', zona: 'izquierda' },
      { id: 'rotar', etiqueta: 'Rotar', accesibilidad: 'Rotar la pieza', tecla: 'ArrowUp', zona: 'derecha' },
      { id: 'soltar', etiqueta: 'Soltar', accesibilidad: 'Soltar la pieza', tecla: 'Space', zona: 'derecha' },
    ],
  },
];

/** Devuelve el juego con ese id, o `null` si esta versión de la app no lo tiene. */
export function obtenerMinijuego(id: string): MinijuegoMeta | null {
  return MINIJUEGOS.find((juego) => juego.id === id) ?? null;
}
