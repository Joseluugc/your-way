import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  etiquetaAccesibleSello,
  formatearEstrellas,
  formatearFechaSello,
  type PassportStampCardData,
} from '../domain/gamification/passportView';

import { colores } from '../theme';
interface PassportStampCardProps {
  card: PassportStampCardData;
  indice: number;
  total: number;
  onPress: (card: PassportStampCardData) => void;
}

/**
 * Tarjeta de un sello del pasaporte (Spec 09a). El estado se distingue sin color: icono,
 * texto y borde (discontinuo si está bloqueada). Los iconos se ocultan al lector de pantalla,
 * que lee la etiqueta completa de `etiquetaAccesibleSello`.
 */
export default function PassportStampCard({ card, indice, total, onPress }: PassportStampCardProps) {
  const bloqueada = card.estado === 'BLOQUEADO';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={etiquetaAccesibleSello(card, indice, total)}
      accessibilityHint={
        bloqueada
          ? 'Muestra cómo conseguir este sello'
          : card.estrellas === null
            ? 'Abre la valoración del estand'
            : 'Muestra el detalle del sello'
      }
      onPress={() => onPress(card)}
      style={({ pressed }) => [
        styles.tarjeta,
        bloqueada ? styles.tarjetaBloqueada : styles.tarjetaDesbloqueada,
        pressed && styles.pulsada,
      ]}
      testID={`passport-stamp-${card.standId}`}
    >
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.icono}
      >
        {bloqueada ? '🔒' : '🏅'}
      </Text>
      {card.estado === 'BLOQUEADO' ? (
        <Text style={styles.textoBloqueado}>Bloqueado</Text>
      ) : (
        <View style={styles.datos}>
          <Text style={styles.nombre} numberOfLines={2}>
            {card.standName}
          </Text>
          <Text style={styles.detalle}>{formatearFechaSello(card.scannedAt)}</Text>
          <Text style={card.estrellas === null ? styles.sinValorar : styles.estrellas}>
            {card.estrellas === null ? 'Sin valorar' : formatearEstrellas(card.estrellas)}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tarjeta: {
    flex: 1,
    minHeight: 160,
    minWidth: 44,
    margin: 6,
    padding: 12,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tarjetaBloqueada: { backgroundColor: colores.superficieAlta, borderColor: colores.bordeControl, borderStyle: 'dashed' },
  tarjetaDesbloqueada: { backgroundColor: colores.superficieAlta, borderColor: colores.primario, borderStyle: 'solid' },
  pulsada: { opacity: 0.75 },
  icono: { fontSize: 32, marginBottom: 6 },
  textoBloqueado: { fontSize: 15, fontWeight: '600', color: colores.textoSuave },
  datos: { alignItems: 'center' },
  nombre: { fontSize: 15, fontWeight: '700', color: colores.texto, textAlign: 'center', marginBottom: 4 },
  detalle: { fontSize: 13, color: colores.textoSuave },
  estrellas: { fontSize: 16, color: colores.aviso, marginTop: 2 },
  sinValorar: { fontSize: 13, fontStyle: 'italic', color: colores.textoSuave, marginTop: 2 },
});
