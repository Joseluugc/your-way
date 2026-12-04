/**
 * Tipos y conversiones de la sincronización de retos (Spec 13), compartidos por SQLite y Supabase.
 * - `stand_retos` sigue el patrón PENDING/SYNCED del mapa (`syncMapAndOccupancy`).
 * - `reto_intentos` solo se sube (`syncGamification`), cerrados y una sola vez.
 */
import type { UUID } from '../map/mapTypes';
import type { PreguntaCuestionario, ResultadoIntento, RetoStand } from './reto.ts';

/** Reto con los metadatos de su fila, tal como se sube o se baja. */
export interface RetoSincronizable {
  reto: RetoStand;
  eventoId: UUID;
  creadoPor: UUID | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** Fila de `reto_intentos` que se sube. Nunca lleva `en_curso` ni `synced`. */
export interface RetoIntento {
  id: UUID;
  reto_id: UUID;
  stand_id: UUID;
  evento_id: UUID;
  user_id: UUID;
  resultado: ResultadoIntento;
  aciertos: number | null;
  puntuacion: number | null;
  created_at: string;
}

/** Columnas de `stand_retos` con `preguntas_json` ya convertido desde JSON. */
export interface ColumnasReto {
  id: string;
  stand_id: string;
  tipo: string;
  preguntas: unknown;
  aciertos_minimos: number | null;
  segundos_por_pregunta: number | null;
  minijuego_id: string | null;
  puntuacion_minima: number | null;
  limite_segundos: number | null;
}

function esPregunta(valor: unknown): valor is PreguntaCuestionario {
  if (typeof valor !== 'object' || valor === null) return false;
  const pregunta = valor as Record<string, unknown>;
  return (
    typeof pregunta.enunciado === 'string' &&
    Array.isArray(pregunta.opciones) &&
    pregunta.opciones.every((opcion) => typeof opcion === 'string') &&
    typeof pregunta.correcta === 'number'
  );
}

/** Preguntas de `preguntas_json` ya convertido; `null` si no tiene la forma esperada. */
export function parsearPreguntasCuestionario(valor: unknown): PreguntaCuestionario[] | null {
  if (!Array.isArray(valor) || !valor.every(esPregunta)) return null;
  return valor.map((pregunta) => ({
    enunciado: pregunta.enunciado,
    opciones: [...pregunta.opciones],
    correcta: pregunta.correcta,
  }));
}

/**
 * Reto del dominio a partir de sus columnas; `null` si la fila está incompleta o corrupta (por
 * ejemplo, de una versión futura). No comprueba el catálogo de minijuegos: un `minijuego_id`
 * desconocido se muestra como «no disponible» (Spec 13b).
 */
export function retoDesdeColumnas(columnas: ColumnasReto): RetoStand | null {
  if (columnas.tipo === 'CUESTIONARIO') {
    const preguntas = parsearPreguntasCuestionario(columnas.preguntas);
    if (preguntas === null || columnas.aciertos_minimos === null) return null;
    return {
      id: columnas.id,
      standId: columnas.stand_id,
      tipo: 'CUESTIONARIO',
      preguntas,
      aciertosMinimos: columnas.aciertos_minimos,
      segundosPorPregunta: columnas.segundos_por_pregunta,
    };
  }
  if (columnas.tipo === 'MINIJUEGO') {
    if (columnas.minijuego_id === null || columnas.puntuacion_minima === null) return null;
    return {
      id: columnas.id,
      standId: columnas.stand_id,
      tipo: 'MINIJUEGO',
      minijuegoId: columnas.minijuego_id,
      puntuacionMinima: columnas.puntuacion_minima,
      limiteSegundos: columnas.limite_segundos,
    };
  }
  return null;
}

/** Columnas del reto para guardarlo o subirlo (`preguntas` sin serializar). */
export function columnasDeReto(reto: RetoStand): Omit<ColumnasReto, 'id' | 'stand_id'> {
  if (reto.tipo === 'CUESTIONARIO') {
    return {
      tipo: reto.tipo,
      preguntas: reto.preguntas,
      aciertos_minimos: reto.aciertosMinimos,
      segundos_por_pregunta: reto.segundosPorPregunta,
      minijuego_id: null,
      puntuacion_minima: null,
      limite_segundos: null,
    };
  }
  return {
    tipo: reto.tipo,
    preguntas: null,
    aciertos_minimos: null,
    segundos_por_pregunta: null,
    minijuego_id: reto.minijuegoId,
    puntuacion_minima: reto.puntuacionMinima,
    limite_segundos: reto.limiteSegundos,
  };
}
