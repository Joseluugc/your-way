import { useEffect, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import {
  textoProgreso,
  textoSiguienteTramo,
  type ProgresoPasaporte,
} from '../domain/gamification/passportView';
import { animarMuelle, useReducirMovimiento } from '../lib/movimiento';
import { bordePixel, colores, fuentes } from '../theme';

interface PassportHeaderProps {
  progreso: ProgresoPasaporte;
}

/**
 * Cabecera del pasaporte: porcentaje completado en texto, barra de progreso accesible
 * y el siguiente tramo de premio (Spec 09a y Spec 12, US-12.6). La barra se rellena con un muelle
 * animando `scaleX` desde la izquierda, nunca `width` (Spec 18).
 */
export default function PassportHeader({ progreso }: PassportHeaderProps) {
  const texto = textoProgreso(progreso);
  const siguienteTramo = textoSiguienteTramo(progreso);
  const reducir = useReducirMovimiento();
  const [relleno] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const animacion = animarMuelle(relleno, progreso.porcentaje / 100, reducir);
    animacion.start();
    return () => animacion.stop();
  }, [progreso.porcentaje, relleno, reducir]);

  return (
    <View style={styles.cabecera}>
      <Text style={styles.progreso}>{texto}</Text>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Progreso del pasaporte"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progreso.porcentaje}
        aria-valuetext={texto}
        style={styles.barra}
      >
        <Animated.View testID="progreso-relleno" style={[styles.relleno, { transform: [{ scaleX: relleno }] }]} />
      </View>
      {siguienteTramo ? <Text style={styles.tramo}>{siguienteTramo}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  cabecera: { paddingHorizontal: 6, paddingTop: 12, paddingBottom: 8 },
  progreso: { fontSize: 15, fontFamily: fuentes.pixel, color: colores.texto, marginBottom: 8 },
  barra: { height: 18, backgroundColor: colores.fondo, overflow: 'hidden', ...bordePixel(colores.bordeControl) },
  relleno: { width: '100%', height: '100%', backgroundColor: colores.primario, transformOrigin: 'left' },
  tramo: { fontSize: 15, color: colores.textoSuave, marginTop: 8 },
});
