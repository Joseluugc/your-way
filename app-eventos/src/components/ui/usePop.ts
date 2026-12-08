import { useCallback, useState } from 'react';
import { Animated } from 'react-native';
import { DURACION, MUELLE_VIVO, animarMuelle, useReducirMovimiento } from '../../lib/movimiento';

/**
 * Animaciones de premio y error (Spec 18), solo con `transform`:
 * - `pop()`: escala 1 → 1,08 → 1 con muelle vivo (sello, logro, acierto).
 * - `sacudir()`: tres oscilaciones horizontales cortas (respuesta fallada).
 * Con «Reducir movimiento» no hacen nada: el estado ya se dice con texto, icono y color.
 */
export function usePop() {
  const reducir = useReducirMovimiento();
  const [escala] = useState(() => new Animated.Value(1));
  const [desplazamiento] = useState(() => new Animated.Value(0));

  const pop = useCallback(() => {
    if (reducir) return;
    escala.setValue(1);
    Animated.sequence([
      Animated.timing(escala, { toValue: 1.08, duration: DURACION.corta, useNativeDriver: true }),
      animarMuelle(escala, 1, reducir, { muelle: MUELLE_VIVO }),
    ]).start();
  }, [escala, reducir]);

  const sacudir = useCallback(() => {
    if (reducir) return;
    desplazamiento.setValue(0);
    const paso = (x: number) => Animated.timing(desplazamiento, { toValue: x, duration: 50, useNativeDriver: true });
    Animated.sequence([paso(-6), paso(6), paso(-4), paso(4), paso(-2), paso(0)]).start();
  }, [desplazamiento, reducir]);

  return {
    pop,
    sacudir,
    estilo: { transform: [{ scale: escala }, { translateX: desplazamiento }] },
  };
}
