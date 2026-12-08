/**
 * Paleta de la estética arcade neón (Spec 18): fondo berenjena de tipo CRT y acentos neón.
 * Inspirada en el tema ARCADE de hallmark. Constantes puras, sin React Native: la usan las
 * pantallas, los componentes y los tests de contraste (`tests/temaContraste.test.mjs`).
 *
 * Contraste (WCAG 2.1 AA) comprobado sobre `fondo`, `superficie` y `superficieAlta`:
 * - `texto`, `textoSuave`, `textoBloqueado` y los acentos cumplen 4,5:1 como texto normal.
 * - `bordeControl` cumple 3:1 (1.4.11) como borde de un control.
 * - `borde` es solo decorativo (separadores y tarjetas, no controles).
 * - `sobreNeon` es el texto sobre un relleno neón (botones primarios, chips).
 */
export const colores = {
  /** Fondo de toda la app. */
  fondo: '#140B24',
  /** Tarjetas, barras y modales. */
  superficie: '#1F1236',
  /** Superficie sobre superficie: campos, filas seleccionadas. */
  superficieAlta: '#2B1A4A',
  /** Separadores y contornos decorativos. */
  borde: '#4E3380',
  /** Contorno de controles (botones secundarios, campos). */
  bordeControl: '#8A6CCC',
  /** Sombra dura de los bordes pixel. */
  sombra: '#07030F',

  texto: '#F5EEFF',
  textoSuave: '#C3B3E6',
  /** Texto e iconos de lo bloqueado o desactivado. */
  textoBloqueado: '#A595C4',

  /** Cian neón: acción principal, pestaña activa, progreso. */
  primario: '#2DE2E6',
  /** Magenta neón: logros, realces. */
  acento: '#FF3EA5',
  /** Verde ácido: éxito, acierto, insignias. */
  exito: '#B6FF3B',
  /** Brasa: avisos. */
  aviso: '#FF9F1C',
  /** Error, peligro, respuesta fallada. */
  peligro: '#FF5470',

  /** Texto sobre un relleno neón. */
  sobreNeon: '#140B24',
  /** Fondo de la capa de un modal (con transparencia: no cuenta para el contraste). */
  velo: 'rgba(7, 3, 15, 0.8)',
} as const;

export type ColorTema = keyof typeof colores;
