import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  etiquetaAccesibleSello,
  formatearEstrellas,
  formatearFechaSello,
  type PassportStampCardData,
} from '../domain/gamification/passportView';
import { bordePixel, colores, fuentes } from '../theme';
import EntradaAnimada from './ui/EntradaAnimada';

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
    <EntradaAnimada indice={indice} style={styles.celda}>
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
        <View style={styles.datos}>
          <Text style={[styles.nombre, styles.nombreBloqueado]} numberOfLines={2}>
            {card.standName}
          </Text>
          <Text style={styles.textoBloqueado}>Bloqueado</Text>
        </View>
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
    </EntradaAnimada>
  );
}

const styles = StyleSheet.create({
  celda: { flex: 1, margin: 6 },
  tarjeta: {
    flex: 1,
    minHeight: 160,
    minWidth: 44,
    padding: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tarjetaBloqueada: { backgroundColor: colores.superficie, ...bordePixel(colores.bordeControl), borderStyle: 'dashed' },
  tarjetaDesbloqueada: { backgroundColor: colores.superficieAlta, ...bordePixel(colores.primario) },
  pulsada: { opacity: 0.75, transform: [{ scale: 0.97 }] },
  icono: { fontSize: 32, marginBottom: 6 },
  textoBloqueado: { fontSize: 13, fontFamily: fuentes.pixel, color: colores.textoSuave },
  datos: { alignItems: 'center' },
  nombre: { fontSize: 15, fontWeight: '700', color: colores.texto, textAlign: 'center', marginBottom: 4 },
  nombreBloqueado: { color: colores.textoSuave },
  detalle: { fontSize: 13, color: colores.textoSuave },
  estrellas: { fontSize: 16, color: colores.aviso, marginTop: 2 },
  sinValorar: { fontSize: 13, fontStyle: 'italic', color: colores.textoSuave, marginTop: 2 },
});
