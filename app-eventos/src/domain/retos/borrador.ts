/**
 * Borrador del formulario del reto (Spec 13, TASK-48). Los números se editan como texto; al
 * guardar, `retoDesdeBorrador` los convierte y `validarReto` decide. Lógica pura: sin React Native.
 */
import type { UUID } from '../map/mapTypes';
import { MINIJUEGOS } from '../minijuegos/catalogo.ts';
import { LIMITES_RETO, type PreguntaCuestionario, type RetoStand, type TipoReto } from './reto.ts';

export interface BorradorPregunta {
  enunciado: string;
  opciones: string[];
  correcta: number;
}

export interface BorradorReto {
  /** `null` si el stand aún no tiene reto: se le dará un id al guardar. */
  id: UUID | null;
  standId: UUID;
  tipo: TipoReto;
  preguntas: BorradorPregunta[];
  aciertosMinimos: string;
  /** Vacío: sin límite por pregunta. */
  segundosPorPregunta: string;
  minijuegoId: string;
  puntuacionMinima: string;
  /** Vacío: sin límite de tiempo. */
  limiteSegundos: string;
}

export function preguntaVacia(): BorradorPregunta {
  return { enunciado: '', opciones: ['', ''], correcta: 0 };
}

/**
 * Borrador a partir del reto actual del stand. Rellena también los campos del otro tipo con
 * valores por defecto. `tipo`: tipo de un reto nuevo (Spec 17: el editor ya no cambia de tipo).
 */
export function borradorDesdeReto(
  reto: RetoStand | null,
  standId: UUID,
  tipo: TipoReto = 'CUESTIONARIO',
): BorradorReto {
  const base: BorradorReto = {
    id: reto?.id ?? null,
    standId,
    tipo: reto?.tipo ?? tipo,
    preguntas: [preguntaVacia()],
    aciertosMinimos: '1',
    segundosPorPregunta: '',
    minijuegoId: MINIJUEGOS[0]?.id ?? '',
    puntuacionMinima: '',
    limiteSegundos: '',
  };
  if (reto?.tipo === 'CUESTIONARIO') {
    return {
      ...base,
      preguntas: reto.preguntas.map((p) => ({ enunciado: p.enunciado, opciones: [...p.opciones], correcta: p.correcta })),
      aciertosMinimos: String(reto.aciertosMinimos),
      segundosPorPregunta: reto.segundosPorPregunta === null ? '' : String(reto.segundosPorPregunta),
    };
  }
  if (reto?.tipo === 'MINIJUEGO') {
    return {
      ...base,
      minijuegoId: reto.minijuegoId,
      puntuacionMinima: String(reto.puntuacionMinima),
      limiteSegundos: reto.limiteSegundos === null ? '' : String(reto.limiteSegundos),
    };
  }
  return base;
}

/**
 * Texto a número entero. Vacío → `null` si es opcional. Cualquier otra cosa que no sea un entero
 * se convierte en `NaN` para que `validarReto` la rechace con su mensaje.
 */
function aEntero(texto: string, opcional: true): number | null;
function aEntero(texto: string, opcional: false): number;
function aEntero(texto: string, opcional: boolean): number | null {
  const limpio = texto.trim();
  if (limpio === '') return opcional ? null : Number.NaN;
  return /^-?\d+$/.test(limpio) ? Number(limpio) : Number.NaN;
}

/** Reto listo para `validarReto`/`guardarReto`. No valida: los errores los da `validarReto`. */
export function retoDesdeBorrador(borrador: BorradorReto, id: UUID): RetoStand {
  if (borrador.tipo === 'CUESTIONARIO') {
    const preguntas: PreguntaCuestionario[] = borrador.preguntas.map((p) => ({
      enunciado: p.enunciado,
      opciones: [...p.opciones],
      correcta: p.correcta,
    }));
    return {
      id,
      standId: borrador.standId,
      tipo: 'CUESTIONARIO',
      preguntas,
      aciertosMinimos: aEntero(borrador.aciertosMinimos, false),
      segundosPorPregunta: aEntero(borrador.segundosPorPregunta, true),
    };
  }
  return {
    id,
    standId: borrador.standId,
    tipo: 'MINIJUEGO',
    minijuegoId: borrador.minijuegoId,
    puntuacionMinima: aEntero(borrador.puntuacionMinima, false),
    limiteSegundos: aEntero(borrador.limiteSegundos, true),
  };
}

export function puedeAnadirPregunta(borrador: BorradorReto): boolean {
  return borrador.preguntas.length < LIMITES_RETO.preguntasMax;
}

export function anadirPregunta(borrador: BorradorReto): BorradorReto {
  if (!puedeAnadirPregunta(borrador)) return borrador;
  return { ...borrador, preguntas: [...borrador.preguntas, preguntaVacia()] };
}

export function quitarPregunta(borrador: BorradorReto, indice: number): BorradorReto {
  if (borrador.preguntas.length <= LIMITES_RETO.preguntasMin) return borrador;
  return { ...borrador, preguntas: borrador.preguntas.filter((_, i) => i !== indice) };
}

export function cambiarPregunta(
  borrador: BorradorReto,
  indice: number,
  cambio: (pregunta: BorradorPregunta) => BorradorPregunta,
): BorradorReto {
  return { ...borrador, preguntas: borrador.preguntas.map((p, i) => (i === indice ? cambio(p) : p)) };
}

export function anadirOpcion(pregunta: BorradorPregunta): BorradorPregunta {
  if (pregunta.opciones.length >= LIMITES_RETO.opcionesMax) return pregunta;
  return { ...pregunta, opciones: [...pregunta.opciones, ''] };
}

/** Quita una opción y mantiene marcada la misma correcta (o la primera si era la quitada). */
export function quitarOpcion(pregunta: BorradorPregunta, indice: number): BorradorPregunta {
  if (pregunta.opciones.length <= LIMITES_RETO.opcionesMin) return pregunta;
  const opciones = pregunta.opciones.filter((_, i) => i !== indice);
  const correcta = pregunta.correcta === indice ? 0 : pregunta.correcta > indice ? pregunta.correcta - 1 : pregunta.correcta;
  return { ...pregunta, opciones, correcta };
}
