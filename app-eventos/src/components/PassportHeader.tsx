import { StyleSheet, Text, View } from 'react-native';
import {
  textoProgreso,
  textoSiguienteTramo,
  type ProgresoPasaporte,
} from '../domain/gamification/passportView';

import { colores } from '../theme';
interface PassportHeaderProps {
  progreso: ProgresoPasaporte;
}

/**
 * Cabecera del pasaporte: porcentaje completado en texto, barra de progreso accesible
 * y el siguiente tramo de premio (Spec 09a y Spec 12, US-12.6).
 */
export default function PassportHeader({ progreso }: PassportHeaderProps) {
  const texto = textoProgreso(progreso);
  const siguienteTramo = textoSiguienteTramo(progreso);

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
        <View style={[styles.relleno, { width: `${progreso.porcentaje}%` }]} />
      </View>
      {siguienteTramo ? <Text style={styles.tramo}>{siguienteTramo}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  cabecera: { paddingHorizontal: 6, paddingTop: 12, paddingBottom: 8 },
  progreso: { fontSize: 16, fontWeight: '600', color: colores.texto, marginBottom: 8 },
  barra: {
    height: 12,
    borderRadius: 6,
    backgroundColor: colores.superficieAlta,
    borderWidth: 1,
    borderColor: colores.bordeControl,
    overflow: 'hidden',
  },
  relleno: { height: '100%', backgroundColor: colores.primario },
  tramo: { fontSize: 15, color: colores.textoSuave, marginTop: 8 },
});
