import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import ValorarStandModal from '../components/ValorarStandModal';
import { textoIntentos, type StampScanTone } from '../domain/nfc/stampScan';
import type { TipoReto } from '../domain/retos/reto';
import { useStampScanner } from '../hooks/useStampScanner';

import { colores, fuentes } from '../theme';
const COLORS = {
  primary: colores.primario,
  text: colores.texto,
  muted: colores.textoSuave,
  background: colores.superficieAlta,
  danger: colores.peligro,
};

/** Colores del resultado con contraste WCAG AA (texto ≥ 4,5:1 sobre su fondo). */
const TONE: Record<StampScanTone, { background: string; border: string; text: string }> = {
  success: { background: colores.superficieAlta, border: colores.primario, text: colores.texto },
  info: { background: colores.superficieAlta, border: colores.primario, text: colores.primario },
  warning: { background: colores.superficieAlta, border: colores.aviso, text: colores.aviso },
};

/**
 * Escáner de sellos (TASK-22): el asistente acerca el móvil al punto NFC de un estand y
 * consigue su sello. Con el adaptador simulado se prueba en Expo Go y en web.
 */
export default function ScannerScreen() {
  const {
    canUse,
    scanning,
    result,
    error,
    scan,
    cancel,
    clearResult,
    standParaValorar,
    cerrarValoracion,
    retoPendiente,
    cerrarReto,
  } = useStampScanner();

  // Spec 13 y 17: el reto elegido se juega en su pantalla; al volver, el escáner queda listo
  // para otro estand.
  const empezarReto = (tipo: TipoReto) => {
    if (!retoPendiente) return;
    const standId = retoPendiente.stand.id;
    cerrarReto();
    clearResult();
    router.push({ pathname: '/reto/[standId]', params: { standId, tipo } });
  };

  if (!canUse) {
    return (
      <View style={styles.centered}>
        <Text style={styles.heading} accessibilityRole="header">
          Escáner de sellos
        </Text>
        <Text style={styles.text}>Únete a un evento para conseguir sellos de sus estands.</Text>
      </View>
    );
  }

  const tone = result ? TONE[result.tone] : null;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">
        Escáner de sellos
      </Text>
      <Text style={styles.text}>
        Acerca el móvil al punto NFC de un estand para conseguir su sello. Funciona sin conexión.
      </Text>

      {result && tone ? (
        <View
          style={[styles.result, { backgroundColor: tone.background, borderColor: tone.border }]}
          testID={`stamp-result-${result.tone}`}
        >
          {/* Texto e icono en una región anunciada; el botón queda fuera para poder enfocarlo. */}
          <View
            accessible
            accessibilityRole="alert"
            accessibilityLabel={result.announcement}
            accessibilityLiveRegion="assertive"
            style={styles.resultCopy}
          >
            <Text
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[styles.resultIcon, { color: tone.text }]}
            >
              {result.icon}
            </Text>
            <Text style={[styles.resultTitle, { color: tone.text }]}>{result.title}</Text>
            <Text style={[styles.resultMessage, { color: tone.text }]}>{result.message}</Text>
          </View>
          {/* TASK-53: tras un sello nuevo se ofrece valorar el estand (Spec 14b, US-14b.2). */}
          <ValorarStandModal stand={standParaValorar} onCerrar={cerrarValoracion} />
          {retoPendiente?.opciones.map((opcion) => {
            const unica = retoPendiente.opciones.length === 1;
            const accion = opcion.reto.tipo === 'CUESTIONARIO' ? 'Hacer quiz' : 'Jugar';
            const etiqueta = unica ? 'Empezar reto' : `${accion} (${textoIntentos(opcion.intentosRestantes)})`;
            return (
              <Pressable
                key={opcion.reto.id}
                accessibilityRole="button"
                accessibilityLabel={
                  unica
                    ? `Empezar el reto de ${retoPendiente.stand.name}`
                    : `${accion} en ${retoPendiente.stand.name}, ${textoIntentos(opcion.intentosRestantes)}`
                }
                onPress={() => empezarReto(opcion.reto.tipo)}
                style={styles.challengeButton}
              >
                <Text style={styles.challengeButtonText}>{etiqueta}</Text>
              </Pressable>
            );
          })}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Escanear otro estand"
            onPress={clearResult}
            style={[styles.secondaryButton, { borderColor: tone.text }]}
          >
            <Text style={[styles.secondaryButtonText, { color: tone.text }]}>Escanear otro estand</Text>
          </Pressable>
        </View>
      ) : null}

      {!result ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={scanning ? 'Leyendo etiqueta' : 'Escanear estand'}
          accessibilityState={{ disabled: scanning, busy: scanning }}
          disabled={scanning}
          onPress={() => void scan()}
          style={[styles.primaryButton, scanning && styles.primaryButtonBusy]}
        >
          {scanning ? <ActivityIndicator color={colores.sobreNeon} /> : null}
          <Text style={styles.primaryButtonText}>{scanning ? 'Acerca el móvil al estand…' : 'Escanear estand'}</Text>
        </Pressable>
      ) : null}

      {scanning ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancelar lectura"
          onPress={cancel}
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
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  challengeButton: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
  },
  challengeButtonText: { color: colores.sobreNeon, fontSize: 16, fontWeight: '600' },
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
  heading: { fontSize: 22, fontFamily: fuentes.pixel, color: COLORS.text },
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
  primaryButtonText: { color: colores.sobreNeon, fontSize: 17, fontWeight: '600' },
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
  resultTitle: { fontSize: 22, fontFamily: fuentes.pixel, textAlign: 'center' },
  resultMessage: { fontSize: 16, textAlign: 'center', lineHeight: 22 },
  error: { color: COLORS.danger, fontSize: 15 },
});
