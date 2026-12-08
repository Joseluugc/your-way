import { StyleSheet, Text, View } from 'react-native';

import { colores, fuentes } from '../theme';
/** Pantalla provisional para las pestañas sin terminar (Spec 08, US-08.4). */
export default function ProximamenteScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.titulo} accessibilityRole="header">
        Próximamente
      </Text>
      <Text style={styles.texto}>Esta sección estará disponible en una próxima versión.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colores.superficie },
  titulo: { fontSize: 22, fontFamily: fuentes.pixel, color: colores.texto, marginBottom: 8 },
  texto: { fontSize: 15, color: colores.textoSuave, textAlign: 'center' },
});
