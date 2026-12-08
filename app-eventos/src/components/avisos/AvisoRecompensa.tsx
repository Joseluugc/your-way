import { useEffect, useState } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import type { AvisoRecompensa as Aviso } from '../../domain/gamification/colaAvisos';
import type { TipoRecompensa } from '../../domain/gamification/events';
import { DURACION, MUELLE, MUELLE_VIVO, animarMuelle, animarTiempo, useReducirMovimiento } from '../../lib/movimiento';
import { bordePixel, colores, fuentes, tamanos } from '../../theme';

const ICONO: Readonly<Record<TipoRecompensa, string>> = { SELLO: '🏅', LOGRO: '🏆', INSIGNIA: '⭐' };
/** Neón del contorno según la recompensa (Spec 18). */
const NEON: Readonly<Record<TipoRecompensa, string>> = {
  SELLO: colores.primario,
  LOGRO: colores.acento,
  INSIGNIA: colores.exito,
};
/** Arrastre hacia abajo a partir del cual se cierra al soltar. */
const UMBRAL_CIERRE = 40;

interface AvisoRecompensaProps {
  aviso: Aviso;
  /** Se toca o se desliza hacia abajo: se cierra antes de tiempo. */
  onCerrar(id: number): void;
}

/**
 * Tarjeta flotante de una recompensa (Spec 17, US-17.5), al estilo de los logros de Steam, con la
 * estética arcade (Spec 18): entra desde abajo con un muelle vivo y su contorno neón dice el tipo.
 * Se cierra al tocarla o deslizándola hacia abajo: el gesto sigue al dedo y, si se suelta antes del
 * umbral, vuelve a su sitio. El cierre por tiempo lo lleva `AvisosRecompensaProvider`. Solo ocupa
 * la tarjeta: el resto de la pantalla sigue recibiendo los toques. Con «Reducir movimiento», solo
 * aparece con un fundido corto.
 */
export default function AvisoRecompensa({ aviso, onCerrar }: AvisoRecompensaProps) {
  const reducir = useReducirMovimiento();
  // Cada aviso se monta de nuevo (`key` = id), así que la animación empieza siempre en 0.
  const [entrada] = useState(() => new Animated.Value(0));
  const [arrastre] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const animacion = animarMuelle(entrada, 1, reducir, { muelle: MUELLE_VIVO });
    animacion.start();
    return () => animacion.stop();
  }, [entrada, reducir]);

  const [gestos] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_evento, { dy }) => Math.abs(dy) > 6,
      onPanResponderMove: (_evento, { dy }) => arrastre.setValue(Math.max(0, dy)),
      onPanResponderRelease: (_evento, { dy }) => {
        if (dy > UMBRAL_CIERRE) {
          animarTiempo(arrastre, 160, DURACION.corta, false).start(() => onCerrar(aviso.id));
        } else {
          Animated.spring(arrastre, { toValue: 0, ...MUELLE, useNativeDriver: true }).start();
        }
      },
    }),
  );

  const translateY = Animated.add(
    entrada.interpolate({ inputRange: [0, 1], outputRange: [reducir ? 0 : 60, 0] }),
    arrastre,
  );
  const neon = NEON[aviso.tipo];

  return (
    <View pointerEvents="box-none" style={styles.capa}>
      {/* Zona del gesto de deslizar: no es un elemento para el lector, que lee el aviso de dentro. */}
      <Animated.View
        {...gestos.panHandlers}
        accessible={false}
        accessibilityRole="none"
        accessibilityLabel="Desliza hacia abajo para cerrar el aviso"
        style={[styles.ancho, { opacity: entrada, transform: [{ translateY }] }]}
      >
        <Pressable
          testID="aviso-recompensa"
          accessibilityRole="alert"
          accessibilityLabel={`${aviso.titulo}: ${aviso.detalle}. Toca para cerrar.`}
          accessibilityLiveRegion="polite"
          onPress={() => onCerrar(aviso.id)}
          style={[styles.tarjeta, bordePixel(neon)]}
        >
          <View style={[styles.marcoIcono, { borderColor: neon }]}>
            <Text style={styles.icono} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {ICONO[aviso.tipo]}
            </Text>
          </View>
          <View style={styles.textos}>
            <Text style={[styles.titulo, { color: neon }]}>{aviso.titulo}</Text>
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
  ancho: { width: '100%', maxWidth: 420 },
  tarjeta: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: colores.superficie,
  },
  marcoIcono: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    backgroundColor: colores.fondo,
  },
  icono: { fontSize: 24, color: colores.texto },
  textos: { flex: 1, gap: 2 },
  titulo: { fontFamily: fuentes.pixel, fontSize: tamanos.pequeno },
  detalle: { color: colores.texto, fontSize: tamanos.subtitulo, fontWeight: '700' },
});
