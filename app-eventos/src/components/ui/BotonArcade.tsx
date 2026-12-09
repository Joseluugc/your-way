import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  type AccessibilityState,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { toqueLigero } from '../../lib/haptics';
import { animarMuelle, useReducirMovimiento } from '../../lib/movimiento';
import { bordePixel, colores, fuentes, tamanos } from '../../theme';

export type VarianteBoton = 'primario' | 'secundario' | 'peligro' | 'acento';

interface BotonArcadeProps {
  /** Texto del botón; también es su nombre accesible si no hay `accessibilityLabel`. */
  texto: string;
  onPress(): void;
  variante?: VarianteBoton;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  disabled?: boolean;
  /** Muestra un indicador de carga y desactiva el botón. */
  cargando?: boolean;
  /** Algo antes del texto (p. ej. un icono decorativo). */
  icono?: ReactNode;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  /** Menos relleno, para filas y barras. */
  compacto?: boolean;
}

const FONDO: Readonly<Record<VarianteBoton, string>> = {
  primario: colores.primario,
  secundario: colores.superficieAlta,
  peligro: colores.peligro,
  acento: colores.acento,
};
const COLOR_TEXTO: Readonly<Record<VarianteBoton, string>> = {
  primario: colores.sobreNeon,
  secundario: colores.texto,
  peligro: colores.sobreNeon,
  acento: colores.sobreNeon,
};

/**
 * Botón arcade (Spec 18): fuente pixel, borde con sombra dura y respuesta al toque con un muelle
 * de escala (0,96) interrumpible y un toque háptico ligero. Con «Reducir movimiento» no escala.
 */
export default function BotonArcade({
  texto,
  onPress,
  variante = 'primario',
  accessibilityLabel,
  accessibilityHint,
  disabled = false,
  cargando = false,
  icono,
  testID,
  style,
  compacto = false,
}: BotonArcadeProps) {
  const reducir = useReducirMovimiento();
  const [escala] = useState(() => new Animated.Value(1));
  const inactivo = disabled || cargando;
  const estado: AccessibilityState = { disabled: inactivo, busy: cargando };

  const pulsar = (destino: number) => {
    if (reducir) return;
    animarMuelle(escala, destino, reducir).start();
  };

  return (
    <Animated.View style={[{ transform: [{ scale: escala }] }, style]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? texto}
        accessibilityHint={accessibilityHint}
        accessibilityState={estado}
        disabled={inactivo}
        onPressIn={() => pulsar(0.96)}
        onPressOut={() => pulsar(1)}
        onPress={() => {
          void toqueLigero();
          onPress();
        }}
        style={[
          styles.boton,
          compacto && styles.compacto,
          bordePixel(variante === 'secundario' ? colores.bordeControl : FONDO[variante]),
          { backgroundColor: FONDO[variante] },
          inactivo && styles.inactivo,
        ]}
      >
        {cargando ? <ActivityIndicator color={COLOR_TEXTO[variante]} /> : icono}
        <Text style={[styles.texto, { color: COLOR_TEXTO[variante] }]}>{texto}</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  boton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  compacto: { minHeight: 44, paddingHorizontal: 12, paddingVertical: 8 },
  inactivo: { opacity: 0.5 },
  texto: { fontFamily: fuentes.pixel, fontSize: tamanos.cuerpo, textAlign: 'center' },
});
