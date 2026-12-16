import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { MapRepository } from '../database/MapRepository';
import { NfcTagRepository, type NfcTagOption } from '../database/NfcTagRepository';
import { eventosDelPerfil } from '../domain/eventos/eventoActivo';
import { useAuth } from '../providers/AuthProvider';
import type { NfcTagType } from '../domain/nfc/nfcTag';
import { codificarRegistroPulsera, esUuidV4 } from '../domain/nfc/pulseraNdef';
import type { SimulatedNfcReader } from '../nfc/SimulatedNfcReader';

import { colores, fuentes } from '../theme';
/** UID que no está en `nfc_tags`, para probar el caso de etiqueta desconocida. */
const UNKNOWN_UID = '04:FF:FF:FF:FF:FF';

const SECTIONS: { type: NfcTagType; title: string }[] = [
  { type: 'USER_WRISTBAND', title: 'Pulseras' },
  { type: 'STAND_POINT', title: 'Estands' },
  { type: 'ZONE_CHECKPOINT', title: 'Puertas de zona' },
];

const COLORS = {
  primary: colores.primario,
  text: colores.texto,
  muted: colores.textoSuave,
  border: colores.borde,
  surface: colores.superficie,
  overlay: 'rgba(0, 0, 0, 0.4)',
};

/**
 * Textos NDEF que tendría la etiqueta: las pulseras vinculadas llevan su registro `p1`
 * (Spec 15); los puntos fijos se identifican por el UID y no llevan nada.
 */
function ndefTextsOf(option: NfcTagOption): string[] {
  if (option.type !== 'USER_WRISTBAND' || !option.user_id || !option.evento_id) return [];
  if (!esUuidV4(option.user_id) || !esUuidV4(option.evento_id)) return [];
  return [codificarRegistroPulsera({ userId: option.user_id, eventoId: option.evento_id })];
}

/**
 * Selector del adaptador NFC simulado (TASK-21, Spec 15): aparece mientras hay una lectura o
 * una grabación en curso y permite elegir una etiqueta de `nfc_tags` en lugar de acercar una
 * real. Solo lista las del evento activo del perfil. Al grabar solo ofrece pulseras: una nueva
 * o una ya vinculada.
 */
export default function SimulatedNfcPicker({ reader }: { reader: SimulatedNfcReader }) {
  const waiting = useSyncExternalStore(reader.subscribe, reader.isWaiting, reader.isWaiting);
  const mode = useSyncExternalStore(reader.subscribe, reader.waitingMode, reader.waitingMode);
  const writing = mode === 'WRITE';
  const database = useSQLiteContext();
  const repository = useMemo(() => new NfcTagRepository(database), [database]);
  const { perfil } = useAuth();
  const [options, setOptions] = useState<NfcTagOption[]>([]);
  const [sinEvento, setSinEvento] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!waiting) return;
    let active = true;
    // Solo las etiquetas del evento del perfil (o el activo del ADMIN), como el mapa y Puertas.
    new MapRepository(database)
      .getEvents()
      .then((eventos) => eventosDelPerfil(eventos, perfil)[0]?.id ?? null)
      .then(async (eventoId) => ({ eventoId, loaded: await repository.listTagOptions(eventoId) }))
      .then(({ eventoId, loaded }) => {
        if (active) {
          setOptions(loaded);
          setSinEvento(eventoId === null);
          setError(null);
        }
      })
      .catch((loadError: unknown) => {
        if (active) setError(String(loadError));
      });
    return () => {
      active = false;
    };
  }, [waiting, repository, database, perfil]);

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
          <Text style={styles.caption}>
            {writing
              ? 'Elige la pulsera en la que quieres grabar el registro.'
              : 'Elige la etiqueta que quieres «acercar».'}
          </Text>
          <ScrollView contentContainerStyle={styles.list}>
            {error && <Text style={styles.caption}>No se han podido cargar las etiquetas: {error}</Text>}
            {sinEvento && !error && (
              <Text style={styles.caption}>
                No hay un evento activo en este móvil: no se muestran etiquetas del evento.
              </Text>
            )}
            {writing && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Pulsera sin grabar</Text>
                <TagButton
                  label="Pulsera nueva (simulada)"
                  uid="UID aleatorio"
                  onPress={() => reader.chooseNewWristband()}
                />
              </View>
            )}
            {SECTIONS.filter(({ type }) => !writing || type === 'USER_WRISTBAND').map(({ type, title }) => {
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
                      onPress={() => reader.choose(tag.uid, ndefTextsOf(tag))}
                    />
                  ))}
                </View>
              );
            })}
            {!writing && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Otros casos</Text>
                <TagButton
                  label="Etiqueta desconocida"
                  uid={UNKNOWN_UID}
                  onPress={() => reader.choose(UNKNOWN_UID)}
                />
                <TagButton
                  label="Pegatina nueva (simulada)"
                  uid="UID aleatorio"
                  onPress={() => reader.chooseNewWristband()}
                />
              </View>
            )}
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
  title: { fontSize: 20, fontFamily: fuentes.pixel, color: COLORS.text },
  caption: { fontSize: 14, color: COLORS.muted },
  list: { gap: 12, paddingVertical: 8 },
  section: { gap: 6 },
  sectionTitle: { fontSize: 15, fontWeight: '600', color: COLORS.text },
  option: {
    minHeight: 48,
    borderRadius: 2,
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
    borderRadius: 2,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { color: COLORS.primary, fontSize: 16, fontWeight: '600' },
});
