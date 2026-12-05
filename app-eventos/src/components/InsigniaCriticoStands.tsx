import { StyleSheet, Text, View } from 'react-native';
import {
  NOMBRE_NIVEL_CRITICO,
  type NivelCritico,
  type ProgresoCritico,
} from '../domain/gamification/criticoStands';
import { textoProgresoCritico } from '../domain/gamification/passportData';

interface InsigniaCriticoStandsProps {
  /** Resultado de `progresoCritico`, ya calculado por `toPassportViewData`. */
  progreso: ProgresoCritico;
}

/** Color de apoyo del borde: el nivel siempre se nombra con texto (US-14b.7). */
const COLOR_NIVEL: Readonly<Record<NivelCritico, string>> = {
  BRONCE: '#8C5A2B',
  PLATA: '#6B7280',
  ORO: '#A16207',
};
const COLOR_SIN_NIVEL = '#5A6A64';

/**
 * Bloque de la insignia «Crítico de stands» del pasaporte (Spec 14b, US-14b.3), p. ej.
 * «Bronce · 3 de 8 valorados · Plata al valorar 1 más». El lector de pantalla lo lee entero.
 */
export default function InsigniaCriticoStands({ progreso }: InsigniaCriticoStandsProps) {
  const texto = textoProgresoCritico(progreso, NOMBRE_NIVEL_CRITICO);
  const color = progreso.nivelActual ? COLOR_NIVEL[progreso.nivelActual] : COLOR_SIN_NIVEL;

  return (
    <View
      accessible
      accessibilityLabel={`Insignia Crítico de stands: ${texto.split(' · ').join(', ')}`}
      style={[styles.bloque, { borderLeftColor: color }]}
      testID="insignia-critico-stands"
    >
      <Text style={styles.titulo}>Crítico de stands</Text>
      <Text style={styles.progreso}>{texto}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bloque: {
    marginHorizontal: 6,
    marginVertical: 8,
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#DCE5E2',
    borderLeftWidth: 6,
    backgroundColor: '#F4F8F7',
  },
  titulo: { fontSize: 16, fontWeight: '700', color: '#173A35', marginBottom: 4 },
  progreso: { fontSize: 15, color: '#304A44' },
});
