import { useEffect, useState, type ReactNode } from 'react';
import { Animated, type StyleProp, type ViewStyle } from 'react-native';
import { animarMuelle, useReducirMovimiento } from '../../lib/movimiento';

interface EntradaAnimadaProps {
  children: ReactNode;
  /** Posición en una lista: escalona la entrada 30 ms por elemento, hasta el sexto. */
  indice?: number;
  /** Desplazamiento inicial hacia abajo, en px. */
  desde?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const ESCALON_MS = 30;
const MAX_ESCALONES = 6;

/**
 * Entrada al montar (Spec 18): fundido y subida de 8 px con muelle, escalonada en listas.
 * Solo `opacity` y `transform`. Con «Reducir movimiento», solo un fundido corto.
 */
export default function EntradaAnimada({ children, indice = 0, desde = 8, style, testID }: EntradaAnimadaProps) {
  const reducir = useReducirMovimiento();
  const [progreso] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const animacion = Animated.sequence([
      Animated.delay(Math.min(indice, MAX_ESCALONES) * ESCALON_MS),
      animarMuelle(progreso, 1, reducir),
    ]);
    animacion.start();
    return () => animacion.stop();
  }, [indice, progreso, reducir]);

  const translateY = progreso.interpolate({ inputRange: [0, 1], outputRange: [reducir ? 0 : desde, 0] });

  return (
    <Animated.View testID={testID} style={[style, { opacity: progreso, transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}
