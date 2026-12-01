import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { NfcTagRepository, type NfcTagOption } from '../database/NfcTagRepository';
import type { NfcTagType } from '../domain/nfc/nfcTag';
import type { SimulatedNfcReader } from '../nfc/SimulatedNfcReader';

/** UID que no está en `nfc_tags`, para probar el caso de etiqueta desconocida. */
const UNKNOWN_UID = '04:FF:FF:FF:FF:FF';

const SECTIONS: { type: NfcTagType; title: string }[] = [
  { type: 'USER_WRISTBAND', title: 'Pulseras' },
  { type: 'STAND_POINT', title: 'Estands' },
  { type: 'ZONE_CHECKPOINT', title: 'Puertas de zona' },
];

const COLORS = {
  primary: '#13695F',
  text: '#1D2B28',
  muted: '#5A6A64',
  border: '#D6E0DD',
  surface: '#FFFFFF',
  overlay: 'rgba(0, 0, 0, 0.4)',
};

/**
 * Selector del adaptador NFC simulado (TASK-21): aparece mientras hay una lectura en curso y
 * permite elegir una etiqueta de `nfc_tags` en lugar de acercar una real.
 */
export default function SimulatedNfcPicker({ reader }: { reader: SimulatedNfcReader }) {
  const waiting = useSyncExternalStore(reader.subscribe, reader.isWaiting, reader.isWaiting);
  const database = useSQLiteContext();
  const repository = useMemo(() => new NfcTagRepository(database), [database]);
  const [options, setOptions] = useState<NfcTagOption[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!waiting) return;
    let active = true;
    repository
      .listTagOptions()
      .then((loaded) => {
        if (active) {
          setOptions(loaded);
          setError(null);
        }
      })
      .catch((loadError: unknown) => {
        if (active) setError(String(loadError));
      });
    return () => {
      active = false;
    };
  }, [waiting, repository]);

  return (
    <Modal
      visible={waiting}
      transparent
      animationType="slide"
      onRequestClose={() => void reader.cancel()}
    >
      <View style={styles.overlay}>
        <View style={styles.sheet} accessibilityViewIsModal>
          <Text style={styles.title} accessibilityRole="header">
            NFC simulado
          </Text>
          <Text style={styles.caption}>Elige la etiqueta que quieres «acercar».</Text>
          <ScrollView contentContainerStyle={styles.list}>
            {error && <Text style={styles.caption}>No se han podido cargar las etiquetas: {error}</Text>}
            {SECTIONS.map(({ type, title }) => {
              const tags = options.filter((option) => option.type === type);
              if (tags.length === 0) return null;
              return (
                <View key={type} style={styles.section}>
                  <Text style={styles.sectionTitle}>{title}</Text>
                  {tags.map((tag) => (
                    <TagButton
                      key={tag.uid}
                      label={tag.label}
                      uid={tag.uid}
                      onPress={() => reader.choose(tag.uid)}
                    />
                  ))}
                </View>
              );
            })}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Otros casos</Text>
              <TagButton
                label="Etiqueta desconocida"
                uid={UNKNOWN_UID}
                onPress={() => reader.choose(UNKNOWN_UID)}
              />
            </View>
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            style={styles.cancel}
            onPress={() => void reader.cancel()}
          >
            <Text style={styles.cancelText}>Cancelar</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function TagButton({ label, uid, onPress }: { label: string; uid: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, etiqueta ${uid}`}
      style={styles.option}
      onPress={onPress}
    >
      <Text style={styles.optionLabel}>{label}</Text>
      <Text style={styles.optionUid}>{uid}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: COLORS.overlay },
  sheet: {
    maxHeight: '80%',
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 16,
    gap: 8,
  },
  title: { fontSize: 20, fontWeight: '700', color: COLORS.text },
  caption: { fontSize: 14, color: COLORS.muted },
  list: { gap: 12, paddingVertical: 8 },
  section: { gap: 6 },
  sectionTitle: { fontSize: 15, fontWeight: '600', color: COLORS.text },
  option: {
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  optionLabel: { fontSize: 15, color: COLORS.text },
  optionUid: { fontSize: 12, color: COLORS.muted },
  cancel: {
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { color: COLORS.primary, fontSize: 16, fontWeight: '600' },
});
