import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { describirEstadoPulsera, type EstadoPulsera } from '../domain/nfc/vincularPulsera';
import { useEstadoPulsera } from '../hooks/useMiPulsera';

/** Sin pulsera activa se invita a vincularla; con ella, se muestra su estado. */
function necesitaVincular(estado: EstadoPulsera): boolean {
  return estado.estado === 'SIN_VINCULAR' || estado.estado === 'RECHAZADA';
}

/**
 * Acceso a «Mi pulsera» (Spec 15, US-15.1) desde el pasaporte y el Resumen del `STAFF`. Muestra
 * si la pulsera está vinculada o no; vincularla es opcional.
 */
export default function TarjetaMiPulsera() {
  const { estado } = useEstadoPulsera();
  if (!estado) return null;

  const pendiente = necesitaVincular(estado);
  const texto = describirEstadoPulsera(estado);
  const titulo = pendiente ? 'Vincula tu pulsera' : texto.titulo;
  const detalle = pendiente
    ? estado.estado === 'RECHAZADA'
      ? texto.detalle
      : 'Acércala a tu móvil para que otros guarden tu contacto y el staff valide tu acceso.'
    : texto.detalle;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${titulo}. ${detalle}`}
      accessibilityHint="Abre Mi pulsera"
      onPress={() => router.push('/pulsera')}
      style={[styles.tarjeta, pendiente ? styles.tarjetaAviso : styles.tarjetaOk]}
    >
      <View style={styles.textos}>
        <Text style={styles.titulo}>{titulo}</Text>
        <Text style={styles.detalle}>{detalle}</Text>
      </View>
      <Text style={styles.flecha} importantForAccessibility="no">
        ›
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tarjeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginHorizontal: 6,
    marginVertical: 8,
    minHeight: 56,
  },
  tarjetaAviso: { backgroundColor: '#FFF4E0', borderColor: '#E8C48A' },
  tarjetaOk: { backgroundColor: '#FFFFFF', borderColor: '#D6E0DD' },
  textos: { flex: 1, gap: 4 },
  titulo: { fontSize: 16, fontWeight: '700', color: '#1D2B28' },
  detalle: { fontSize: 14, color: '#304A44' },
  flecha: { fontSize: 26, color: '#13695F' },
});
