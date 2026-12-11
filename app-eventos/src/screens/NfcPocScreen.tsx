import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NfcScanRecord, ScanOutcome } from '../domain/nfc/scanTag';
import type { ResolvedNfcTag } from '../domain/nfc/nfcTag';
import type { NfcWriteFailureReason } from '../domain/nfc/nfcReader';
import { buscarRegistroPulsera } from '../domain/nfc/pulseraNdef';
import { useNfcPoc, type NfcPocWriteOutcome } from '../hooks/useNfcPoc';

import { colores, fuentes } from '../theme';
const COLORS = {
  primary: colores.primario,
  text: colores.texto,
  muted: colores.textoSuave,
  border: colores.borde,
  surface: colores.superficie,
  background: colores.superficieAlta,
  success: colores.exito,
  warning: colores.aviso,
  danger: colores.peligro,
};

function describeTag(tag: ResolvedNfcTag): string {
  switch (tag.type) {
    case 'USER_WRISTBAND':
      return `Pulsera de asistente · usuario ${tag.userId}`;
    case 'STAND_POINT':
      return `Punto NFC de estand · ${tag.standId}`;
    case 'ZONE_CHECKPOINT':
      return `Control de zona · ${tag.zoneId}`;
  }
}

function describeFailure(outcome: Extract<ScanOutcome, { ok: false }>): string {
  switch (outcome.reason) {
    case 'CANCELLED':
      return 'Lectura cancelada.';
    case 'TIMEOUT':
      return 'No se ha detectado ningún tag en 30 s. Vuelve a intentarlo.';
    case 'UNSUPPORTED':
      return 'Este dispositivo no puede leer NFC.';
    case 'UNREADABLE':
      return 'Se ha leído un tag, pero sin UID válido ni registro de Your Way.';
    case 'FAILED':
      return 'No se ha podido leer, vuelve a acercarlo.';
    case 'INVALID_UID':
      return 'El UID leído no tiene un formato válido.';
    case 'UNKNOWN_TAG':
      return 'Tag no reconocido: no está en nfc_tags.';
    case 'INCONSISTENT_TAG':
      return 'Tag registrado con datos incompletos.';
  }
}

const WRITE_FAILURES: Record<NfcWriteFailureReason, string> = {
  CANCELLED: 'Grabación cancelada.',
  TIMEOUT: 'No se ha detectado ninguna pulsera en 30 s.',
  UNSUPPORTED: 'Este dispositivo no puede escribir NFC.',
  UNREADABLE: 'La etiqueta no da un UID de hardware válido.',
  NOT_WRITABLE: 'La etiqueta no admite NDEF (no escribible).',
  READ_ONLY: 'La etiqueta está protegida contra escritura.',
  NO_SPACE: 'El registro no cabe en la etiqueta.',
  UNKNOWN_RECORD: 'Al releer no aparece el registro escrito.',
  FAILED: 'No se ha podido escribir, vuelve a acercarla.',
};

function describeWrite(outcome: NfcPocWriteOutcome): string {
  return outcome.ok
    ? `Registro grabado y verificado en ${outcome.uid}.`
    : `${WRITE_FAILURES[outcome.reason]} (${outcome.reason})`;
}

/** Lo que dice el registro de pulsera `p1`, si la etiqueta lo lleva. */
function describeWristbandRecord(ndefTexts: string[]): string {
  const pulsera = buscarRegistroPulsera(ndefTexts);
  if (pulsera.ok) return `usuario ${pulsera.userId} · evento ${pulsera.eventoId}`;
  return pulsera.motivo === 'UNSUPPORTED_VERSION' ? 'versión no soportada' : '—';
}

function ScanDetails({ record }: { record: NfcScanRecord }) {
  return (
    <View style={styles.details}>
      <Text style={styles.detailLine}>UID: {record.uid} ({record.uidSource})</Text>
      <Text style={styles.detailLine}>Tecnologías: {record.techTypes.join(', ') || '—'}</Text>
      <Text style={styles.detailLine}>NDEF: {record.ndefTexts.join(' | ') || '—'}</Text>
      <Text style={styles.detailLine}>Pulsera p1: {describeWristbandRecord(record.ndefTexts)}</Text>
      <Text style={styles.detailLine}>Resolución local: {record.durationMs} ms</Text>
    </View>
  );
}

export default function NfcPocScreen() {
  const nfc = useNfcPoc();
  const outcome = nfc.lastOutcome;
  const unknownUid =
    outcome && !outcome.ok && outcome.reason === 'UNKNOWN_TAG' ? outcome.uid : null;
  const busy = nfc.scanning || nfc.writing;
  const canScan = nfc.availability === 'READY' && !busy;
  const canWrite = canScan && nfc.canWriteOwnWristband;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Prueba de concepto NFC</Text>
        <Text style={styles.subtitle}>
          Lee un tag y lo resuelve contra la base de datos local, sin usar la red.
        </Text>

        <View style={styles.card} accessibilityRole="summary">
          <Text style={styles.cardTitle}>Estado del lector</Text>
          <Text style={styles.caption}>
            Adaptador:{' '}
            {nfc.kind === null ? 'comprobando…' : nfc.kind === 'REAL' ? 'NFC real' : 'simulado'}
          </Text>
          {nfc.availability === 'CHECKING' && <Text style={styles.body}>Comprobando…</Text>}
          {nfc.availability === 'READY' && (
            <Text style={[styles.body, { color: COLORS.success }]}>NFC listo</Text>
          )}
          {nfc.availability === 'DISABLED' && (
            <>
              <Text style={[styles.body, { color: COLORS.warning }]}>
                El NFC está desactivado.
              </Text>
              {Platform.OS === 'android' && (
                <Pressable
                  accessibilityRole="button"
                  style={styles.secondaryButton}
                  onPress={() => void nfc.openSettings()}
                >
                  <Text style={styles.secondaryButtonText}>Abrir ajustes de NFC</Text>
                </Pressable>
              )}
            </>
          )}
          {nfc.availability === 'UNSUPPORTED' && (
            <Text style={[styles.body, { color: COLORS.danger }]}>
              NFC no disponible. Usa un dispositivo físico con un development build (no
              funciona en Expo Go, emuladores ni web).
            </Text>
          )}
        </View>

        {nfc.simulationAvailable && (
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: nfc.forceSimulated }}
            style={styles.secondaryButton}
            onPress={() => nfc.setForceSimulated(!nfc.forceSimulated)}
          >
            <Text style={styles.secondaryButtonText}>
              {nfc.forceSimulated ? 'Usar NFC real si está disponible' : 'Forzar NFC simulado'}
            </Text>
          </Pressable>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !canScan }}
          disabled={!canScan}
          style={[styles.primaryButton, !canScan && styles.buttonDisabled]}
          onPress={() => void nfc.scan()}
        >
          <Text style={styles.primaryButtonText}>
            {nfc.scanning ? 'Acerca el tag…' : 'Escanear tag'}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: !canWrite }}
          disabled={!canWrite}
          style={[styles.secondaryButton, !canWrite && styles.buttonDisabled]}
          onPress={() => void nfc.writeOwnWristband()}
        >
          <Text style={styles.secondaryButtonText}>
            {nfc.writing ? 'Acerca la pulsera y no la retires…' : 'Grabar mi registro de pulsera'}
          </Text>
        </Pressable>
        {!nfc.canWriteOwnWristband && (
          <Text style={styles.caption}>Para grabar el registro hace falta un evento activo.</Text>
        )}
        {busy && Platform.OS === 'android' && (
          <Pressable
            accessibilityRole="button"
            style={styles.secondaryButton}
            onPress={() => void nfc.cancel()}
          >
            <Text style={styles.secondaryButtonText}>Cancelar</Text>
          </Pressable>
        )}

        {outcome && (
          <View style={styles.card} accessibilityLiveRegion="polite">
            <Text style={styles.cardTitle}>Última lectura</Text>
            <Text style={styles.body}>
              {outcome.ok ? describeTag(outcome.tag) : describeFailure(outcome)}
            </Text>
            {'record' in outcome && <ScanDetails record={outcome.record} />}
          </View>
        )}

        {nfc.lastWrite && (
          <View style={styles.card} accessibilityLiveRegion="polite">
            <Text style={styles.cardTitle}>Última grabación</Text>
            <Text
              style={[styles.body, { color: nfc.lastWrite.ok ? COLORS.success : COLORS.danger }]}
            >
              {describeWrite(nfc.lastWrite)}
            </Text>
            <Text style={styles.caption}>
              Prueba del adaptador: no vincula la pulsera en el servidor (US-15.1).
            </Text>
          </View>
        )}

        {unknownUid && nfc.usersWithoutWristband.length > 0 && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Vincular como pulsera de prueba</Text>
            <Text style={styles.caption}>
              Solo para la prueba: guarda el UID en nfc_tags. La vinculación real es la US-02.3.
            </Text>
            {nfc.usersWithoutWristband.map((user) => (
              <Pressable
                key={user.id}
                accessibilityRole="button"
                style={styles.secondaryButton}
                onPress={() => void nfc.linkTestWristband(unknownUid, user.id)}
              >
                <Text style={styles.secondaryButtonText}>{user.name}</Text>
              </Pressable>
            ))}
          </View>
        )}

        {nfc.error && <Text style={[styles.body, { color: COLORS.danger }]}>{nfc.error}</Text>}

        <Text style={styles.sectionTitle}>Lecturas guardadas en SQLite</Text>
        {nfc.history.length === 0 ? (
          <Text style={styles.caption}>Todavía no hay lecturas.</Text>
        ) : (
          nfc.history.map((record) => (
            <View key={record.id} style={styles.historyItem}>
              <Text style={styles.historyTitle}>
                {record.resolution} · {record.uid}
              </Text>
              <Text style={styles.caption}>
                {new Date(record.scannedAt).toLocaleString('es-ES')} · {record.durationMs} ms
              </Text>
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: 16, gap: 12 },
  title: { fontSize: 22, fontFamily: fuentes.pixel, color: COLORS.text },
  subtitle: { fontSize: 15, color: COLORS.muted },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 16,
    gap: 8,
  },
  cardTitle: { fontSize: 16, fontWeight: '600', color: COLORS.text },
  sectionTitle: { fontSize: 18, fontWeight: '600', color: COLORS.text, marginTop: 8 },
  body: { fontSize: 15, color: COLORS.text },
  caption: { fontSize: 13, color: COLORS.muted },
  details: { gap: 4 },
  detailLine: { fontSize: 13, color: COLORS.text, fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }) },
  primaryButton: {
    backgroundColor: COLORS.primary,
    borderRadius: 2,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: { color: colores.sobreNeon, fontSize: 15, fontFamily: fuentes.pixel },
  buttonDisabled: { opacity: 0.4 },
  secondaryButton: {
    borderRadius: 2,
    borderWidth: 1,
    borderColor: COLORS.primary,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  secondaryButtonText: { color: COLORS.primary, fontSize: 15, fontFamily: fuentes.pixel },
  historyItem: {
    backgroundColor: COLORS.surface,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 12,
    gap: 2,
  },
  historyTitle: { fontSize: 14, fontWeight: '600', color: COLORS.text },
});
