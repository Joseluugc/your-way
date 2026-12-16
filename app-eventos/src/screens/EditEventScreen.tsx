import { useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useSQLiteContext } from 'expo-sqlite';
import {
  actualizarConfiguracionEvento,
  type CambioPlanoEvento,
  type Evento,
} from '../database/eventQueries';
import { eventMapFileStorage } from '../database/eventMapFileStorage';
import {
  validarAforoGlobal,
  validarImagenMapa,
  type ImagenMapaSeleccionada,
} from '../domain/eventos/validarEventoMapa';
import { puedeEditarConfiguracionEvento } from '../domain/eventos/permisosEvento';
import { useAuth } from '../providers/AuthProvider';
import { useSync } from '../providers/SyncProvider';
import { showMessage } from '../utils/dialogs';

import { colores, fuentes } from '../theme';
interface Props {
  evento: Evento;
  onClose: () => void;
}

export default function EditEventScreen({ evento, onClose }: Props) {
  const db = useSQLiteContext();
  const { perfil } = useAuth();
  const { requestSync } = useSync();
  const [aforoGlobal, setAforoGlobal] = useState(String(evento.aforo_global));
  const [cambioPlano, setCambioPlano] = useState<CambioPlanoEvento>(
    evento.mapa_eliminar_pendiente === 1 ? { tipo: 'quitar' } : { tipo: 'mantener' },
  );
  const [aforoError, setAforoError] = useState<string | null>(null);
  const [planoError, setPlanoError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const puedeEditar = puedeEditarConfiguracionEvento(perfil, evento);
  const imagenVisible =
    cambioPlano.tipo === 'reemplazar'
      ? cambioPlano.imagen.uri
      : cambioPlano.tipo === 'quitar'
        ? null
        : evento.mapa_local_uri;
  const existePlano = Boolean(evento.mapa_local_uri || evento.mapa_path);

  const seleccionarPlano = async () => {
    try {
      const permiso = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permiso.granted) {
        setPlanoError('Se necesita permiso para acceder a la galería y seleccionar el plano del recinto.');
        return;
      }
      const resultado = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 1,
      });
      if (resultado.canceled) return;

      const asset = resultado.assets[0];
      if (!asset) {
        setPlanoError('No se pudo obtener la imagen seleccionada.');
        return;
      }
      const imagen: ImagenMapaSeleccionada = {
        uri: asset.uri,
        mimeType: asset.mimeType ?? null,
        sizeBytes: asset.fileSize ?? null,
      };
      const validationError = validarImagenMapa(imagen);
      if (validationError) {
        setPlanoError(validationError);
        return;
      }
      setCambioPlano({ tipo: 'reemplazar', imagen });
      setPlanoError(null);
      setError(null);
    } catch (pickerError) {
      setPlanoError(
        `No se pudo abrir la galería (${pickerError instanceof Error ? pickerError.message : String(pickerError)}).`,
      );
    }
  };

  const guardar = async () => {
    const validationError = validarAforoGlobal(aforoGlobal);
    setAforoError(validationError);
    setError(null);
    if (validationError) return;
    if (!puedeEditar) {
      setError('Solo el ADMIN organizador puede editar el aforo y el plano de este evento activo.');
      return;
    }

    setGuardando(true);
    try {
      const result = await actualizarConfiguracionEvento(
        db,
        evento.id,
        perfil,
        aforoGlobal,
        cambioPlano,
        eventMapFileStorage,
      );
      requestSync();
      if (result.avisoLimpiezaLocal) {
        showMessage('Cambios guardados', result.avisoLimpiezaLocal);
      }
      onClose();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {!puedeEditar ? (
        <Text accessibilityRole="alert" style={styles.error}>
          Solo el ADMIN organizador puede editar un evento activo.
        </Text>
      ) : null}
      <Text style={styles.eventTitle}>{evento.titulo}</Text>
      <Text style={styles.label}>Aforo global</Text>
      <TextInput
        accessibilityLabel="Aforo global"
        editable={puedeEditar && !guardando}
        keyboardType="number-pad"
        onChangeText={(value) => {
          setAforoGlobal(value);
          setAforoError(validarAforoGlobal(value));
        }}
        style={styles.input}
        value={aforoGlobal}
      />
      {aforoError ? <Text accessibilityRole="alert" style={styles.error}>{aforoError}</Text> : null}
      <Text style={styles.hint}>
        Reducir el límite no expulsa miembros; se bloquearán nuevas incorporaciones hasta quedar por debajo.
      </Text>

      <Text style={styles.label}>Plano del recinto</Text>
      {imagenVisible ? (
        <Image
          accessibilityLabel="Vista previa del plano del recinto"
          resizeMode="contain"
          source={{ uri: imagenVisible }}
          style={styles.preview}
        />
      ) : (
        <Text style={styles.hint}>
          {cambioPlano.tipo === 'quitar'
            ? 'El plano se quitará al guardar.'
            : existePlano
              ? 'El plano remoto no está disponible en este dispositivo.'
              : 'Este evento todavía no tiene plano.'}
        </Text>
      )}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={cambioPlano.tipo === 'reemplazar' ? 'Cambiar plano seleccionado' : 'Seleccionar plano nuevo'}
          disabled={!puedeEditar || guardando}
          onPress={() => void seleccionarPlano()}
          style={styles.secondaryButton}
        >
          <Text style={styles.secondaryText}>
            {cambioPlano.tipo === 'reemplazar' ? 'Cambiar plano' : 'Seleccionar plano'}
          </Text>
        </Pressable>
        {cambioPlano.tipo === 'reemplazar' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancelar cambio de plano"
            disabled={guardando}
            onPress={() => {
              setCambioPlano(evento.mapa_eliminar_pendiente === 1 ? { tipo: 'quitar' } : { tipo: 'mantener' });
              setPlanoError(null);
            }}
            style={styles.secondaryButton}
          >
            <Text style={styles.secondaryText}>Cancelar cambio</Text>
          </Pressable>
        ) : null}
        {existePlano && cambioPlano.tipo !== 'quitar' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Quitar plano del evento"
            disabled={!puedeEditar || guardando}
            onPress={() => {
              setCambioPlano({ tipo: 'quitar' });
              setPlanoError(null);
            }}
            style={styles.removeButton}
          >
            <Text style={styles.removeText}>Quitar plano</Text>
          </Pressable>
        ) : null}
        {cambioPlano.tipo === 'quitar' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancelar eliminación del plano"
            disabled={guardando}
            onPress={() => setCambioPlano({ tipo: 'mantener' })}
            style={styles.secondaryButton}
          >
            <Text style={styles.secondaryText}>Cancelar eliminación</Text>
          </Pressable>
        ) : null}
      </View>
      {planoError ? <Text accessibilityRole="alert" style={styles.error}>{planoError}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <Text style={styles.hint}>Los cambios se guardan en este dispositivo y se sincronizan cuando haya conexión.</Text>
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Guardar cambios del evento"
          accessibilityState={{ disabled: !puedeEditar || guardando, busy: guardando }}
          disabled={!puedeEditar || guardando}
          onPress={() => void guardar()}
          style={[styles.saveButton, (!puedeEditar || guardando) && styles.disabled]}
        >
          <Text style={styles.saveText}>{guardando ? 'Guardando…' : 'Guardar cambios'}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancelar edición del evento"
          disabled={guardando}
          onPress={onClose}
          style={styles.cancelButton}
        >
          <Text style={styles.cancelText}>Cancelar</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 10, backgroundColor: colores.superficie, flexGrow: 1 },
  eventTitle: { color: colores.texto, fontSize: 18, fontFamily: fuentes.pixel, marginBottom: 8 },
  label: { color: colores.texto, fontSize: 14, fontWeight: '700', marginTop: 8 },
  input: {
    borderWidth: 1,
    borderColor: colores.bordeControl,
    borderRadius: 2,
    backgroundColor: colores.superficie,
    color: colores.texto,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
  },
  preview: { width: '100%', height: 190, borderRadius: 2, backgroundColor: colores.superficieAlta },
  hint: { color: colores.textoSuave, fontSize: 12, lineHeight: 18 },
  error: { color: colores.peligro, fontSize: 13 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 5 },
  secondaryButton: {
    minHeight: 42,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colores.primario,
    borderRadius: 2,
    paddingHorizontal: 13,
  },
  secondaryText: { color: colores.primario, fontSize: 13, fontWeight: '600' },
  removeButton: {
    minHeight: 42,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colores.peligro,
    borderRadius: 2,
    paddingHorizontal: 13,
  },
  removeText: { color: colores.peligro, fontSize: 13, fontWeight: '600' },
  saveButton: {
    minHeight: 46,
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colores.primario,
    borderRadius: 2,
    paddingHorizontal: 16,
  },
  saveText: { color: colores.sobreNeon, fontSize: 15, fontWeight: '700' },
  cancelButton: { minHeight: 46, justifyContent: 'center', paddingHorizontal: 14 },
  cancelText: { color: colores.primario, fontSize: 14, fontWeight: '600' },
  disabled: { opacity: 0.55 },
});
