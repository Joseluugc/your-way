import { StyleSheet, Text, View } from 'react-native';
import {
  textoProgreso,
  textoSiguienteTramo,
  type ProgresoPasaporte,
} from '../domain/gamification/passportView';

interface PassportHeaderProps {
  xpTotal: number;
  progreso: ProgresoPasaporte;
}

/**
 * Cabecera del pasaporte: XP total, porcentaje completado en texto, barra de progreso accesible
 * y el siguiente tramo de premio (Spec 09a y Spec 12, US-12.6).
 */
export default function PassportHeader({ xpTotal, progreso }: PassportHeaderProps) {
  const texto = textoProgreso(progreso);
  const siguienteTramo = textoSiguienteTramo(progreso);

  return (
    <View style={styles.cabecera}>
      <Text style={styles.xp} accessibilityLabel={`${xpTotal} XP en total`}>
        {xpTotal} XP
      </Text>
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
  xp: { fontSize: 24, fontWeight: '800', color: '#13695F', marginBottom: 4 },
  progreso: { fontSize: 16, fontWeight: '600', color: '#173A35', marginBottom: 8 },
  barra: {
    height: 12,
    borderRadius: 6,
    backgroundColor: '#DCE5E2',
    borderWidth: 1,
    borderColor: '#5A6A64',
    overflow: 'hidden',
  },
  relleno: { height: '100%', backgroundColor: '#13695F' },
  tramo: { fontSize: 15, color: '#304A44', marginTop: 8 },
});
