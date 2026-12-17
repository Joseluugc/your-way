import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { describirEstadoPulsera, type EstadoPulsera } from '../domain/nfc/vincularPulsera';
import { useMiPulsera } from '../hooks/useMiPulsera';
import { confirmAction } from '../utils/dialogs';

import { colores, fuentes } from '../theme';
const COLORS = {
  primary: colores.primario,
  text: colores.texto,
  muted: colores.textoSuave,
  border: colores.borde,
  surface: colores.superficie,
  background: colores.superficieAlta,
  success: colores.exito,
  successBg: colores.superficieAlta,
  warning: colores.aviso,
  warningBg: colores.superficieAlta,
  danger: colores.peligro,
  dangerBg: colores.superficieAlta,
};

/** Color del estado: el texto también lo dice, el color no es el único aviso. */
function colorEstado(estado: EstadoPulsera): string {
  switch (estado.estado) {
    case 'VINCULADA':
      return COLORS.success;
    case 'PENDIENTE':
      return COLORS.warning;
    case 'RECHAZADA':
      return COLORS.danger;
    case 'SIN_VINCULAR':
      return COLORS.muted;
  }
}

/**
 * «Mi pulsera» (Spec 15, US-15.1 y US-15.2): estado de la pulsera propia, aviso si el móvil no
 * tiene NFC y vinculación sin red. Revincular y desvincular piden confirmar porque la pulsera
 * activa deja de valer. Desvincular no usa el NFC: sirve también si se ha perdido la pulsera.
 */
export default function MiPulseraScreen() {
  const pulsera = useMiPulsera();
  const { estado, disponibilidad, vinculando, desvinculando, respuesta } = pulsera;
  const tieneActiva = estado?.estado === 'VINCULADA' || estado?.estado === 'PENDIENTE';
  const puedeVincular = disponibilidad === 'READY' && !vinculando && !desvinculando && estado !== null;
  const puedeDesvincular = tieneActiva && !vinculando && !desvinculando;

  const alPulsarDesvincular = () => {
    confirmAction(
      'Desvincular pulsera',
      'Tu pulsera dejará de funcionar: nadie podrá guardar tu contacto con ella ni el staff validar tu acceso hasta que vincules otra.',
      'Desvincular',
      () => void pulsera.desvincular(),
    );
  };

  const alPulsarVincular = () => {
    if (!tieneActiva) {
      void pulsera.vincular();
      return;
    }
    confirmAction(
      'Vincular otra pulsera',
      'La pulsera anterior dejará de funcionar.',
      'Vincular otra',
      () => void pulsera.vincular(),
    );
  };

  const texto = estado ? describirEstadoPulsera(estado) : null;

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.intro}>
          Acerca tu pulsera a tu móvil para vincularla. Así otros miembros pueden guardar tu contacto y
          el staff puede validar tu acceso. La pulsera solo guarda identificadores, ningún dato personal.
        </Text>

        {disponibilidad === 'UNSUPPORTED' && (
          <View style={[styles.aviso, { backgroundColor: COLORS.warningBg }]} accessibilityRole="alert">
            <Text style={[styles.avisoTitulo, { color: COLORS.warning }]}>! Este móvil no tiene NFC</Text>
            <Text style={styles.avisoTexto}>
              Puedes seguir usando la app, pero para vincular la pulsera necesitas un móvil con NFC.
            </Text>
          </View>
        )}
        {disponibilidad === 'DISABLED' && (
          <View style={[styles.aviso, { backgroundColor: COLORS.warningBg }]} accessibilityRole="alert">
            <Text style={[styles.avisoTitulo, { color: COLORS.warning }]}>! El NFC está desactivado</Text>
            <Text style={styles.avisoTexto}>Actívalo en los ajustes del móvil para vincular tu pulsera.</Text>
            {Platform.OS === 'android' && (
              <Pressable
                accessibilityRole="button"
                style={styles.botonSecundario}
                onPress={() => void pulsera.abrirAjustesNfc()}
              >
                <Text style={styles.textoBotonSecundario}>Abrir ajustes de NFC</Text>
              </Pressable>
            )}
          </View>
        )}

        <View style={styles.tarjeta} accessibilityRole="summary">
          <Text style={styles.etiqueta}>Estado</Text>
          {estado && texto ? (
            <>
              <Text style={[styles.estadoTitulo, { color: colorEstado(estado) }]}>{texto.titulo}</Text>
              <Text style={styles.estadoDetalle}>{texto.detalle}</Text>
            </>
          ) : (
            <ActivityIndicator color={COLORS.primary} accessibilityLabel="Cargando el estado de la pulsera" />
          )}
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !puedeVincular, busy: vinculando }}
          disabled={!puedeVincular}
          style={[styles.botonPrimario, !puedeVincular && styles.botonDesactivado]}
          onPress={alPulsarVincular}
        >
          <Text style={styles.textoBotonPrimario}>
            {vinculando
              ? 'Acerca tu pulsera y no la retires…'
              : tieneActiva
                ? 'Vincular otra pulsera'
                : 'Vincular pulsera'}
          </Text>
        </Pressable>
        {vinculando && Platform.OS === 'android' && (
          <Pressable
            accessibilityRole="button"
            style={styles.botonSecundario}
            onPress={() => void pulsera.cancelar()}
          >
            <Text style={styles.textoBotonSecundario}>Cancelar</Text>
          </Pressable>
        )}
        {tieneActiva && !vinculando && (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !puedeDesvincular, busy: desvinculando }}
            accessibilityHint="Tu pulsera dejará de funcionar en el evento"
            disabled={!puedeDesvincular}
            style={[styles.botonPeligro, !puedeDesvincular && styles.botonDesactivado]}
            onPress={alPulsarDesvincular}
          >
            <Text style={styles.textoBotonPeligro}>Desvincular pulsera</Text>
          </Pressable>
        )}

        {respuesta && (
          <View
            style={[
              styles.respuesta,
              {
                backgroundColor: respuesta.exito
                  ? COLORS.successBg
                  : respuesta.haptic === 'error'
                    ? COLORS.dangerBg
                    : COLORS.warningBg,
              },
            ]}
            accessibilityLiveRegion="polite"
            testID="respuesta-vinculacion"
          >
            <Text style={styles.respuestaIcono} accessibilityElementsHidden importantForAccessibility="no">
              {respuesta.icono}
            </Text>
            <View style={styles.respuestaTextos}>
              <Text style={styles.respuestaTitulo}>{respuesta.titulo}</Text>
              <Text style={styles.respuestaMensaje}>{respuesta.mensaje}</Text>
            </View>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: 16, gap: 14 },
  intro: { fontSize: 15, color: COLORS.text, lineHeight: 21 },
  aviso: { borderRadius: 2, padding: 14, gap: 6 },
  avisoTitulo: { fontSize: 16, fontFamily: fuentes.pixel },
  avisoTexto: { fontSize: 14, color: COLORS.text },
  tarjeta: {
    backgroundColor: COLORS.surface,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 16,
    gap: 6,
  },
  etiqueta: { fontSize: 13, color: COLORS.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  estadoTitulo: { fontSize: 19, fontFamily: fuentes.pixel },
  estadoDetalle: { fontSize: 14, color: COLORS.text },
  botonPrimario: {
    backgroundColor: COLORS.primary,
    borderRadius: 2,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  botonDesactivado: { opacity: 0.4 },
  textoBotonPrimario: { color: colores.sobreNeon, fontSize: 15, fontFamily: fuentes.pixel },
  botonSecundario: {
    borderRadius: 2,
    borderWidth: 1,
    borderColor: COLORS.primary,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  textoBotonSecundario: { color: COLORS.primary, fontSize: 15, fontFamily: fuentes.pixel },
  botonPeligro: {
    borderRadius: 2,
    borderWidth: 1,
    borderColor: COLORS.danger,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  textoBotonPeligro: { color: COLORS.danger, fontSize: 15, fontFamily: fuentes.pixel },
  respuesta: { flexDirection: 'row', gap: 12, borderRadius: 2, padding: 14, alignItems: 'center' },
  respuestaIcono: { fontSize: 28, fontWeight: '700', color: COLORS.text, width: 32, textAlign: 'center' },
  respuestaTextos: { flex: 1, gap: 4 },
  respuestaTitulo: { fontSize: 17, fontFamily: fuentes.pixel, color: COLORS.text },
  respuestaMensaje: { fontSize: 15, color: COLORS.text },
});
