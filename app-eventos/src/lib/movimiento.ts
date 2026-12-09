import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';
import { DURACION, MUELLE, MUELLE_VIVO } from './movimientoConstantes';

/**
 * Movimiento de la app (Spec 18). Reglas de `common-mobile-animation` y de las pautas de
 * movimiento de Apple:
 * - Duraciones: corta 100–150 ms (pulsar), media 250–350 ms (entrar, modales, avisos), larga
 *   400–600 ms (progreso). Nunca más de 600 ms.
 * - Nunca easing lineal: muelles o curvas de salida.
 * - Solo `transform` y `opacity`, siempre con `useNativeDriver`.
 * - Con «Reducir movimiento» no hay muelles, desplazamientos ni sacudidas: un fundido corto.
 */
export { DURACION, MUELLE, MUELLE_VIVO } from './movimientoConstantes';

export const CURVA_SALIDA = Easing.out(Easing.cubic);

/** `true` si el sistema tiene activado «Reducir movimiento». Se actualiza si cambia. */
export function useReducirMovimiento(): boolean {
  const [reducir, setReducir] = useState(false);
  useEffect(() => {
    let vivo = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((valor) => {
        if (vivo) setReducir(valor);
      })
      .catch(() => undefined);
    const suscripcion = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducir);
    return () => {
      vivo = false;
      suscripcion.remove();
    };
  }, []);
  return reducir;
}

/**
 * Lleva `valor` a `destino` con un muelle; con «Reducir movimiento», con un fundido corto
 * (`DURACION.corta`) o al instante si `instantaneo`.
 */
export function animarMuelle(
  valor: Animated.Value,
  destino: number,
  reducir: boolean,
  { muelle = MUELLE, instantaneo = false }: { muelle?: typeof MUELLE | typeof MUELLE_VIVO; instantaneo?: boolean } = {},
): Animated.CompositeAnimation {
  if (reducir) {
    return Animated.timing(valor, {
      toValue: destino,
      duration: instantaneo ? 0 : DURACION.corta,
      easing: CURVA_SALIDA,
      useNativeDriver: true,
    });
  }
  return Animated.spring(valor, { toValue: destino, ...muelle, useNativeDriver: true });
}

/** Curva con salida suave para animaciones por tiempo (nunca lineal). */
export function animarTiempo(
  valor: Animated.Value,
  destino: number,
  duracion: number,
  reducir: boolean,
): Animated.CompositeAnimation {
  return Animated.timing(valor, {
    toValue: destino,
    duration: reducir ? 0 : Math.min(duracion, DURACION.maxima),
    easing: CURVA_SALIDA,
    useNativeDriver: true,
  });
}
