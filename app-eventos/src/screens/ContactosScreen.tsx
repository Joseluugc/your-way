import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import TarjetaMiPulsera from '../components/TarjetaMiPulsera';
import type { ContactoGuardado } from '../database/LeadRepository';
import type { LeadScanTone } from '../domain/b2b/leadScan';
import { useContactos } from '../hooks/useContactos';

const COLORS = {
  primary: '#13695F',
  text: '#1D2B28',
  muted: '#5A6A64',
  background: '#F4F7F6',
  surface: '#FFFFFF',
  border: '#D6E0DD',
  danger: '#A3261B',
};

/** Colores del resultado con contraste WCAG AA (texto ≥ 4,5:1 sobre su fondo). */
const TONE: Record<LeadScanTone, { background: string; border: string; text: string }> = {
  success: { background: '#E7F4EC', border: '#23804F', text: '#17532F' },
  info: { background: '#E8F0FB', border: '#2F5FA7', text: '#1E3F70' },
  warning: { background: '#FDF1E2', border: '#A85F08', text: '#6B3D06' },
};

/**
 * Contactos B2B (Spec 15, US-15.4): «Lectura networking» lee con el móvil la pulsera de otra
 * persona del evento y guarda su contacto sin conexión. Debajo, los contactos guardados en el
 * evento; su nombre, empresa y LinkedIn llegan con la sincronización.
 */
export default function ContactosScreen() {
  const { puedeUsar, leyendo, resultado, error, contactos, leerPulsera, cancelar, limpiarResultado } =
    useContactos();

  if (!puedeUsar) {
    return (
      <View style={styles.centered}>
        <Text style={styles.heading} accessibilityRole="header">
          Contactos
        </Text>
        <Text style={styles.text}>Únete a un evento para guardar los contactos de otros asistentes.</Text>
      </View>
    );
  }

  const tone = resultado ? TONE[resultado.tone] : null;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">
        Contactos
      </Text>
      <Text style={styles.text}>
        Acerca el móvil a la pulsera de otra persona para guardar su contacto. Funciona sin conexión.
      </Text>

      <TarjetaMiPulsera />

      {resultado && tone ? (
        <View
          style={[styles.result, { backgroundColor: tone.background, borderColor: tone.border }]}
          testID={`lead-result-${resultado.tone}`}
        >
          <View
            accessible
            accessibilityRole="alert"
            accessibilityLabel={resultado.announcement}
            accessibilityLiveRegion="assertive"
            style={styles.resultCopy}
          >
            <Text
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[styles.resultIcon, { color: tone.text }]}
            >
              {resultado.icon}
            </Text>
            <Text style={[styles.resultTitle, { color: tone.text }]}>{resultado.title}</Text>
            <Text style={[styles.resultMessage, { color: tone.text }]}>{resultado.message}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Leer otra pulsera"
            onPress={limpiarResultado}
            style={[styles.secondaryButton, { borderColor: tone.text }]}
          >
            <Text style={[styles.secondaryButtonText, { color: tone.text }]}>Leer otra pulsera</Text>
          </Pressable>
        </View>
      ) : null}

      {!resultado ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={leyendo ? 'Leyendo pulsera' : 'Iniciar lectura networking'}
          accessibilityState={{ disabled: leyendo, busy: leyendo }}
          disabled={leyendo}
          onPress={() => void leerPulsera()}
          style={[styles.primaryButton, leyendo && styles.primaryButtonBusy]}
        >
          {leyendo ? <ActivityIndicator color="#FFFFFF" /> : null}
          <Text style={styles.primaryButtonText}>
            {leyendo ? 'Acerca el móvil a la pulsera…' : 'Lectura networking'}
          </Text>
        </Pressable>
      ) : null}

      {leyendo ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancelar lectura"
          onPress={cancelar}
          style={styles.secondaryButton}
        >
          <Text style={styles.secondaryButtonText}>Cancelar</Text>
        </Pressable>
      ) : null}

      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}

      <Text style={styles.subheading} accessibilityRole="header">
        {`Tus contactos en este evento (${contactos.length})`}
      </Text>
      {contactos.length === 0 ? (
        <Text style={styles.text}>Aún no has guardado ningún contacto.</Text>
      ) : (
        contactos.map((contacto) => <FilaContacto key={contacto.id} contacto={contacto} />)
      )}
    </ScrollView>
  );
}

function FilaContacto({ contacto }: { contacto: ContactoGuardado }) {
  const nombre = contacto.nombre ?? 'Contacto pendiente de sincronizar';
  const detalles = [contacto.empresa, contacto.linkedinUrl].filter((valor): valor is string => !!valor);
  return (
    <View
      accessible
      accessibilityLabel={[nombre, ...detalles].join('. ')}
      style={styles.contacto}
      testID="contacto"
    >
      <Text style={[styles.contactoNombre, !contacto.nombre && styles.contactoPendiente]}>{nombre}</Text>
      {detalles.map((detalle) => (
        <Text key={detalle} style={styles.contactoDetalle}>
          {detalle}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.background },
  container: { padding: 16, gap: 16 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
    backgroundColor: COLORS.background,
  },
  heading: { fontSize: 24, fontWeight: '700', color: COLORS.text },
  subheading: { fontSize: 18, fontWeight: '700', color: COLORS.text, marginTop: 8 },
  text: { fontSize: 16, color: COLORS.muted, lineHeight: 22 },
  primaryButton: {
    minHeight: 56,
    borderRadius: 12,
    backgroundColor: COLORS.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  primaryButtonBusy: { opacity: 0.85 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 17, fontWeight: '600' },
  secondaryButton: {
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  secondaryButtonText: { color: COLORS.primary, fontSize: 16, fontWeight: '600' },
  result: { borderWidth: 2, borderRadius: 14, padding: 16, gap: 16 },
  resultCopy: { alignItems: 'center', gap: 6 },
  resultIcon: { fontSize: 40, fontWeight: '700' },
  resultTitle: { fontSize: 22, fontWeight: '700', textAlign: 'center' },
  resultMessage: { fontSize: 16, textAlign: 'center', lineHeight: 22 },
  error: { color: COLORS.danger, fontSize: 15 },
  contacto: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
  contactoNombre: { fontSize: 16, fontWeight: '600', color: COLORS.text },
  contactoPendiente: { fontWeight: '400', fontStyle: 'italic', color: COLORS.muted },
  contactoDetalle: { fontSize: 15, color: COLORS.muted },
});
