import { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import type { AvisoRecompensa as Aviso } from '../../domain/gamification/colaAvisos';
import type { TipoRecompensa } from '../../domain/gamification/events';

const ICONO: Readonly<Record<TipoRecompensa, string>> = { SELLO: '🏅', LOGRO: '🏆', INSIGNIA: '⭐' };

interface AvisoRecompensaProps {
  aviso: Aviso;
  /** Se toca el aviso: se cierra antes de tiempo. */
  onCerrar(id: number): void;
}

/**
 * Tarjeta flotante de una recompensa (Spec 17, US-17.5), al estilo de los logros de Steam: entra
 * deslizándose desde abajo con el icono, el título y el nombre. Se cierra al tocarla; el cierre
 * por tiempo lo lleva `AvisosRecompensaProvider`. Solo ocupa la tarjeta: el resto de la pantalla
 * sigue recibiendo los toques.
 */
export default function AvisoRecompensa({ aviso, onCerrar }: AvisoRecompensaProps) {
  // Cada aviso se monta de nuevo (`key` = id), así que la animación empieza siempre en 0.
  const [entrada] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.timing(entrada, { toValue: 1, duration: 250, useNativeDriver: true }).start();
  }, [entrada]);

  const translateY = entrada.interpolate({ inputRange: [0, 1], outputRange: [40, 0] });

  return (
    <View pointerEvents="box-none" style={styles.capa}>
      <Animated.View style={[styles.sombra, { opacity: entrada, transform: [{ translateY }] }]}>
        <Pressable
          testID="aviso-recompensa"
          accessibilityRole="alert"
          accessibilityLabel={`${aviso.titulo}: ${aviso.detalle}. Toca para cerrar.`}
          accessibilityLiveRegion="polite"
          onPress={() => onCerrar(aviso.id)}
          style={styles.tarjeta}
        >
          <Text style={styles.icono} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {ICONO[aviso.tipo]}
          </Text>
          <View style={styles.textos}>
            <Text style={styles.titulo}>{aviso.titulo}</Text>
            <Text style={styles.detalle} numberOfLines={2}>
              {aviso.detalle}
            </Text>
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Encima de las pestañas: deja sitio a la barra inferior.
  capa: { position: 'absolute', left: 0, right: 0, bottom: 96, alignItems: 'center', paddingHorizontal: 16 },
  sombra: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  tarjeta: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#3A4A57',
    backgroundColor: '#1B2838',
  },
  icono: { fontSize: 28, color: '#FFFFFF' },
  textos: { flex: 1 },
  titulo: { color: '#C7D5E0', fontSize: 13, fontWeight: '700', textTransform: 'uppercase' },
  detalle: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
});
