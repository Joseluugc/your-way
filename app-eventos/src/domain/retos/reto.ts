/**
 * Reto de un stand (Spec 13): cuestionario tipo test o minijuego del catálogo de la Spec 13b.
 * Lógica pura, sin React Native ni Expo: los tests la ejecutan con Node.
 */
import type { PerfilActivo } from '../auth/authTypes';
import type { Stand, UUID } from '../map/mapTypes';
import { obtenerMinijuego } from '../minijuegos/catalogo.ts';

/**
 * Intentos por persona, stand y tipo de reto (Spec 17): 1 el cuestionario y 3 el minijuego. Fijos:
 * no se configuran por reto.
 */
export const MAX_INTENTOS_POR_TIPO: Readonly<Record<TipoReto, number>> = { CUESTIONARIO: 1, MINIJUEGO: 3 };

/** Nombre corto de cada tipo en la interfaz. */
export const NOMBRE_TIPO_RETO: Readonly<Record<TipoReto, string>> = { CUESTIONARIO: 'Quiz', MINIJUEGO: 'Juego' };

export const LIMITES_RETO = {
  preguntasMin: 1,
  preguntasMax: 10,
  enunciadoMax: 200,
  opcionesMin: 2,
  opcionesMax: 4,
  opcionMax: 100,
  segundosPorPreguntaMin: 5,
  segundosPorPreguntaMax: 120,
  limiteSegundosMin: 10,
  limiteSegundosMax: 600,
  /** Máximo de un `INTEGER` de Postgres (`puntuacion_minima`). */
  puntuacionMax: 2_147_483_647,
} as const;

export interface PreguntaCuestionario {
  /** 1–200 caracteres tras recortar. */
  enunciado: string;
  /** 2–4 opciones, cada una de 1–100 caracteres tras recortar, sin repetir. */
  opciones: readonly string[];
  /** Índice de la única opción correcta dentro de `opciones`. */
  correcta: number;
}

export interface RetoCuestionario {
  id: UUID;
  standId: UUID;
  tipo: 'CUESTIONARIO';
  preguntas: readonly PreguntaCuestionario[];
  aciertosMinimos: number;
  /** `null` = sin límite. Al agotarse, la pregunta cuenta como fallada. */
  segundosPorPregunta: number | null;
}

export interface RetoMinijuego {
  id: UUID;
  standId: UUID;
  tipo: 'MINIJUEGO';
  /** Id estable del catálogo de la Spec 13b. Es `string` porque llega de la base de datos. */
  minijuegoId: string;
  puntuacionMinima: number;
  /** `null` = sin límite. Lo aplica `MinijuegoReto` (`limiteSegundos`). */
  limiteSegundos: number | null;
}

export type RetoStand = RetoCuestionario | RetoMinijuego;

export type TipoReto = RetoStand['tipo'];

export type ResultadoIntento = 'SUPERADO' | 'FALLADO' | 'ABANDONADO';

export type RetoErrorCode =
  | 'SIN_PREGUNTAS'
  | 'DEMASIADAS_PREGUNTAS'
  | 'ENUNCIADO_INVALIDO'
  | 'OPCIONES_INVALIDAS'
  | 'CORRECTA_INVALIDA'
  | 'ACIERTOS_MINIMOS_INVALIDOS'
  | 'SEGUNDOS_INVALIDOS'
  | 'MINIJUEGO_DESCONOCIDO'
  | 'PUNTUACION_INVALIDA'
  | 'LIMITE_INVALIDO'
  | 'NO_AUTORIZADO';

const RETO_ERROR_MESSAGES: Record<RetoErrorCode, string> = {
  SIN_PREGUNTAS: 'El cuestionario necesita al menos una pregunta.',
  DEMASIADAS_PREGUNTAS: `El cuestionario admite como mucho ${LIMITES_RETO.preguntasMax} preguntas.`,
  ENUNCIADO_INVALIDO: `Cada pregunta necesita un enunciado de 1 a ${LIMITES_RETO.enunciadoMax} caracteres.`,
  OPCIONES_INVALIDAS:
    `Cada pregunta necesita de ${LIMITES_RETO.opcionesMin} a ${LIMITES_RETO.opcionesMax} opciones ` +
    `distintas, de 1 a ${LIMITES_RETO.opcionMax} caracteres.`,
  CORRECTA_INVALIDA: 'Marca una sola opción correcta en cada pregunta.',
  ACIERTOS_MINIMOS_INVALIDOS: 'Los aciertos mínimos deben estar entre 1 y el número de preguntas.',
  SEGUNDOS_INVALIDOS:
    `El tiempo por pregunta debe ser un número entero de ${LIMITES_RETO.segundosPorPreguntaMin} ` +
    `a ${LIMITES_RETO.segundosPorPreguntaMax} segundos.`,
  MINIJUEGO_DESCONOCIDO: 'Elige un minijuego del catálogo.',
  PUNTUACION_INVALIDA: 'La puntuación mínima debe ser un número entero mayor que 0.',
  LIMITE_INVALIDO:
    `El límite de tiempo debe ser un número entero de ${LIMITES_RETO.limiteSegundosMin} ` +
    `a ${LIMITES_RETO.limiteSegundosMax} segundos.`,
  NO_AUTORIZADO: 'No puedes editar el reto de este stand.',
};

export class RetoError extends Error {
  readonly code: RetoErrorCode;

  constructor(code: RetoErrorCode) {
    super(RETO_ERROR_MESSAGES[code]);
    this.name = 'RetoError';
    this.code = code;
  }
}

/** Longitud en caracteres visibles (no en unidades UTF-16), tras recortar. */
function longitud(texto: string): number {
  return [...texto.trim()].length;
}

function esEnteroEntre(valor: number, min: number, max: number): boolean {
  return Number.isInteger(valor) && valor >= min && valor <= max;
}

function validarPregunta(pregunta: PreguntaCuestionario): void {
  const enunciado = longitud(pregunta.enunciado);
  if (enunciado < 1 || enunciado > LIMITES_RETO.enunciadoMax) throw new RetoError('ENUNCIADO_INVALIDO');

  const { opciones } = pregunta;
  if (opciones.length < LIMITES_RETO.opcionesMin || opciones.length > LIMITES_RETO.opcionesMax) {
    throw new RetoError('OPCIONES_INVALIDAS');
  }
  for (const opcion of opciones) {
    const largo = longitud(opcion);
    if (largo < 1 || largo > LIMITES_RETO.opcionMax) throw new RetoError('OPCIONES_INVALIDAS');
  }
  const normalizadas = new Set(opciones.map((opcion) => opcion.trim().toLocaleLowerCase('es')));
  if (normalizadas.size !== opciones.length) throw new RetoError('OPCIONES_INVALIDAS');

  if (!esEnteroEntre(pregunta.correcta, 0, opciones.length - 1)) throw new RetoError('CORRECTA_INVALIDA');
}

function validarCuestionario(reto: RetoCuestionario): void {
  const total = reto.preguntas.length;
  if (total < LIMITES_RETO.preguntasMin) throw new RetoError('SIN_PREGUNTAS');
  if (total > LIMITES_RETO.preguntasMax) throw new RetoError('DEMASIADAS_PREGUNTAS');
  reto.preguntas.forEach(validarPregunta);
  if (!esEnteroEntre(reto.aciertosMinimos, 1, total)) throw new RetoError('ACIERTOS_MINIMOS_INVALIDOS');
  if (
    reto.segundosPorPregunta !== null &&
    !esEnteroEntre(
      reto.segundosPorPregunta,
      LIMITES_RETO.segundosPorPreguntaMin,
      LIMITES_RETO.segundosPorPreguntaMax,
    )
  ) {
    throw new RetoError('SEGUNDOS_INVALIDOS');
  }
}

function validarMinijuego(reto: RetoMinijuego): void {
  if (obtenerMinijuego(reto.minijuegoId) === null) throw new RetoError('MINIJUEGO_DESCONOCIDO');
  if (!esEnteroEntre(reto.puntuacionMinima, 1, LIMITES_RETO.puntuacionMax)) {
    throw new RetoError('PUNTUACION_INVALIDA');
  }
  if (
    reto.limiteSegundos !== null &&
    !esEnteroEntre(reto.limiteSegundos, LIMITES_RETO.limiteSegundosMin, LIMITES_RETO.limiteSegundosMax)
  ) {
    throw new RetoError('LIMITE_INVALIDO');
  }
}

/** Lanza `RetoError` con el primer problema encontrado. No comprueba permisos. */
export function validarReto(reto: RetoStand): void {
  if (reto.tipo === 'CUESTIONARIO') validarCuestionario(reto);
  else validarMinijuego(reto);
}

/**
 * ¿Puede el perfil crear, editar o quitar el reto del stand? Es UX: la autorización real es la
 * función `puede_editar_reto` de la RLS.
 * - `ADMIN`: solo ve su evento activo, así que es su organizador (Spec 09b).
 * - `STAFF` del evento del stand.
 * - `EXHIBITOR` del evento del stand, si es su expositor (`stands.owner_id`).
 */
export function puedeEditarReto(perfil: PerfilActivo | null, stand: Stand): boolean {
  if (!perfil || stand.deleted_at) return false;
  if (perfil.rol === 'ADMIN') return true;
  const evento = perfil.evento;
  if (!evento || evento.id !== stand.evento_id) return false;
  if (evento.rol === 'STAFF') return true;
  return evento.rol === 'EXHIBITOR' && stand.owner_id === perfil.id;
}

/** Igual que `puedeEditarReto`, pero lanza `RetoError('NO_AUTORIZADO')`. */
export function assertPuedeEditarReto(perfil: PerfilActivo | null, stand: Stand): void {
  if (!puedeEditarReto(perfil, stand)) throw new RetoError('NO_AUTORIZADO');
}
