/**
 * Reto superado → sello (Spec 13, US-13.3). Lógica pura, sin React Native ni Expo.
 *
 * En una sola transacción cierra el intento en curso como `SUPERADO` y crea el sello con sus
 * +100 XP (`sellarDentroDeTransaccion`, el mismo cuerpo que `stampStand`). Si el intento ya no
 * estaba en curso (p. ej. la app lo cerró como `ABANDONADO` al reabrirse), no se sella nada.
 */
import type { ResultadoIntento } from '../retos/reto.ts';
import {
  sellarDentroDeTransaccion,
  type StampStandDependencies,
  type StampStandInput,
  type StampStandResult,
} from './stamp.ts';

/** Cierre de un intento. Lo implementa `RetoRepository` (sobre la misma base que el sello). */
export interface CierreIntentoPort {
  /** `true` si el intento estaba en curso y se ha cerrado. */
  cerrarIntento(
    intentoId: string,
    cierre: { resultado: ResultadoIntento; aciertos?: number | null; puntuacion?: number | null },
  ): Promise<boolean>;
}

export interface CompletarRetoInput extends StampStandInput {
  intentoId: string;
  /** Solo en cuestionarios. */
  aciertos?: number | null;
  /** Solo en minijuegos. */
  puntuacion?: number | null;
}

export class IntentoNoEnCursoError extends Error {
  constructor() {
    super('El intento ya estaba cerrado: vuelve a escanear el estand.');
    this.name = 'IntentoNoEnCursoError';
  }
}

export async function completarReto(
  deps: StampStandDependencies & { intentos: CierreIntentoPort },
  input: CompletarRetoInput,
): Promise<StampStandResult> {
  return deps.repository.withTransaction(async () => {
    const cerrado = await deps.intentos.cerrarIntento(input.intentoId, {
      resultado: 'SUPERADO',
      aciertos: input.aciertos ?? null,
      puntuacion: input.puntuacion ?? null,
    });
    // Lanzar deshace la transacción: no queda nada a medias.
    if (!cerrado) throw new IntentoNoEnCursoError();
    return sellarDentroDeTransaccion(deps, {
      userId: input.userId,
      standId: input.standId,
      eventoId: input.eventoId,
    });
  });
}
