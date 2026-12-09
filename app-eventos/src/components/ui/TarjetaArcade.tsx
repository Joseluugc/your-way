import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { bordePixel, colores } from '../../theme';

interface TarjetaArcadeProps {
  children: ReactNode;
  /** Color del contorno (p. ej. un neón para destacar). */
  borde?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Superficie arcade (Spec 18): fondo `superficie`, contorno pixel y sombra dura. */
export default function TarjetaArcade({ children, borde = colores.borde, style, testID }: TarjetaArcadeProps) {
  return (
    <View testID={testID} style={[styles.tarjeta, bordePixel(borde), style]}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  tarjeta: { backgroundColor: colores.superficie, padding: 14, gap: 8 },
});
