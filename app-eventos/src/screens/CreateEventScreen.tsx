import React, { useState } from 'react';
import {
  Image,
  Pressable,
  Text,
  TextInput,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
} from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import * as ImagePicker from 'expo-image-picker';
import DateTimeField from '../components/DateTimeField';
import { showMessage } from '../utils/dialogs';
import {
  insertEvent,
  getEventos,
  getEventosDelOrganizador,
  generateEventId,
  type NuevoEvento,
} from '../database/eventQueries';
import { eventMapFileStorage } from '../database/eventMapFileStorage';
import {
  validarAforoGlobal,
  validarImagenMapa,
  type ImagenMapaSeleccionada,
} from '../domain/eventos/validarEventoMapa';
import { generarCodigosEvento } from '../domain/eventos/codigoEvento';
import { AVISO_EVENTO_ACTIVO, puedeCrearEvento } from '../domain/eventos/eventoActivo';
import { bytesAleatorios } from '../lib/bytesAleatorios';
import { useAuth } from '../providers/AuthProvider';
import { useSync } from '../providers/SyncProvider';

import { colores, fuentes } from '../theme';
const pad = (n: number) => String(n).padStart(2, '0');
const formatFecha = (d: Date) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
/** El mismo día que `d`, a la hora en punto indicada. */
const aLasHoras = (d: Date, horas: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), horas, 0);

export default function CreateEventScreen({ onClose }: { onClose?: () => void }) {
  const db = useSQLiteContext();
  const { requestSync } = useSync();
  const { perfil } = useAuth();

  const [titulo, setTitulo] = useState('');
  const [ubicacion, setUbicacion] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [aforoGlobal, setAforoGlobal] = useState('');
  const [aforoError, setAforoError] = useState<string | null>(null);
  const [planoSeleccionado, setPlanoSeleccionado] = useState<ImagenMapaSeleccionada | null>(null);
  const [planoError, setPlanoError] = useState<string | null>(null);

  // Por defecto, hoy de 10:00 a 12:00.
  const [hoy] = useState(() => new Date());
  const [textFechaInicio, setTextFechaInicio] = useState(() => formatFecha(hoy));
  const [textFechaFin, setTextFechaFin] = useState(() => formatFecha(hoy));
  const [textHoraInicio, setTextHoraInicio] = useState('10:00');
  const [textHoraFin, setTextHoraFin] = useState('12:00');

  const [dateInicioObj, setDateInicioObj] = useState(() => aLasHoras(hoy, 10));
  const [dateFinObj, setDateFinObj] = useState(() => aLasHoras(hoy, 12));
  const [startTimeObj, setStartTimeObj] = useState(() => aLasHoras(hoy, 10));
  const [endTimeObj, setEndTimeObj] = useState(() => aLasHoras(hoy, 12));

  const [showPickerFechaInicio, setShowPickerFechaInicio] = useState(false);
  const [showPickerFechaFin, setShowPickerFechaFin] = useState(false);
  const [showPickerHoraInicio, setShowPickerHoraInicio] = useState(false);
  const [showPickerHoraFin, setShowPickerHoraFin] = useState(false);

  const cerrarTodosLosPickers = () => {
    setShowPickerFechaInicio(false);
    setShowPickerFechaFin(false);
    setShowPickerHoraInicio(false);
    setShowPickerHoraFin(false);
  };

  const abrirFechaInicio = () => {
    setShowPickerFechaInicio(true);
    setShowPickerFechaFin(false);
    setShowPickerHoraInicio(false);
    setShowPickerHoraFin(false);
  };

  const abrirFechaFin = () => {
    setShowPickerFechaFin(true);
    setShowPickerFechaInicio(false);
    setShowPickerHoraInicio(false);
    setShowPickerHoraFin(false);
  };

  const abrirHoraInicio = () => {
    setShowPickerHoraInicio(true);
    setShowPickerFechaInicio(false);
    setShowPickerFechaFin(false);
    setShowPickerHoraFin(false);
  };

  const abrirHoraFin = () => {
    setShowPickerHoraFin(true);
    setShowPickerFechaInicio(false);
    setShowPickerFechaFin(false);
    setShowPickerHoraInicio(false);
  };

  const formatHora = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

  const onDateInicioChange = (selectedDate: Date) => {
    setDateInicioObj(selectedDate);
    setTextFechaInicio(formatFecha(selectedDate));
  };

  const onDateFinChange = (selectedDate: Date) => {
    setDateFinObj(selectedDate);
    setTextFechaFin(formatFecha(selectedDate));
  };

  const onStartTimeChange = (selectedTime: Date) => {
    setStartTimeObj(selectedTime);
    setTextHoraInicio(formatHora(selectedTime));
  };

  const onEndTimeChange = (selectedTime: Date) => {
    setEndTimeObj(selectedTime);
    setTextHoraFin(formatHora(selectedTime));
  };

  const parseDateTimeToISO = (dateStr: string, timeStr: string) => {
    const [d, m, y] = dateStr.split('/').map(Number);
    const [h, min] = timeStr.split(':').map(Number);
    if (!d || !m || !y || h === undefined || min === undefined) return null;
    return new Date(y, m - 1, d, h, min, 0);
  };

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
      const seleccion: ImagenMapaSeleccionada = {
        uri: asset.uri,
        mimeType: asset.mimeType ?? null,
        sizeBytes: asset.fileSize ?? null,
      };
      const error = validarImagenMapa(seleccion);
      if (error) {
        setPlanoSeleccionado(null);
        setPlanoError(error);
        return;
      }
      setPlanoSeleccionado(seleccion);
      setPlanoError(null);
    } catch (error) {
      setPlanoError(
        `No se pudo abrir la galería (${error instanceof Error ? error.message : String(error)}).`,
      );
    }
  };

  const handleGuardarEvento = async () => {
    cerrarTodosLosPickers();
    // Solo un ADMIN crea eventos; la RLS de Supabase lo impone igualmente (Spec 09b).
    if (perfil?.rol !== 'ADMIN') {
      showMessage('Sin permiso', 'Solo un administrador puede crear eventos.');
      return;
    }
    // Un evento activo por ADMIN (Spec 09b): comprobación local, también sin conexión.
    if (!puedeCrearEvento(await getEventosDelOrganizador(db, perfil.id))) {
      showMessage('Evento activo', AVISO_EVENTO_ACTIVO);
      return;
    }
    if (!titulo.trim() || !ubicacion.trim()) {
      showMessage('Campos incompletos', 'Por favor, rellena el título y la ubicación.');
      return;
    }

    const errorAforo = validarAforoGlobal(aforoGlobal);
    setAforoError(errorAforo);
    if (errorAforo) return;

    if (planoSeleccionado) {
      const errorPlano = validarImagenMapa(planoSeleccionado);
      setPlanoError(errorPlano);
      if (errorPlano) return;
    }

    const startDateTime = parseDateTimeToISO(textFechaInicio, textHoraInicio);
    const endDateTime = parseDateTimeToISO(textFechaFin, textHoraFin);

    if (!startDateTime || !endDateTime) {
      showMessage('Formato incorrecto', 'Usa el formato DD/MM/YYYY para la fecha y HH:MM para la hora.');
      return;
    }

    if (startDateTime >= endDateTime) {
      showMessage('Error de horario', 'La fecha y hora de fin debe ser posterior a la de inicio.');
      return;
    }

    // Spec 09b: los dos códigos se generan en el móvil, también sin conexión.
    const codigos = generarCodigosEvento(bytesAleatorios);
    const nuevoEvento: NuevoEvento = {
      id: generateEventId(),
      titulo: titulo.trim(),
      fecha_inicio: startDateTime.toISOString(),
      fecha_fin: endDateTime.toISOString(),
      ubicacion: ubicacion.trim(),
      // Aquí aplicamos la limpieza de la descripción:
      descripcion: descripcion.trim().replace(/\n+/g, ' - ') || null,
      codigo: codigos.codigo,
      codigo_staff: codigos.codigoStaff,
      organizador_id: perfil.id,
      aforo_global: Number(aforoGlobal.trim()),
    };

    try {
      if (planoSeleccionado) {
        await insertEvent(db, nuevoEvento, planoSeleccionado, eventMapFileStorage);
      } else {
        await insertEvent(db, nuevoEvento);
      }
      requestSync();

      const eventosEnBaseDeDatos = await getEventos(db);
      console.log('\n--- BBDD ACTUALIZADA: TABLA EVENTOS ---');
      
      const eventosFormateados = eventosEnBaseDeDatos.map((ev) => {
        const inicio = new Date(ev.fecha_inicio);
        const fin = new Date(ev.fecha_fin);

        const fechaInicioStr = inicio.toLocaleDateString('es-ES');
        const fechaFinStr = fin.toLocaleDateString('es-ES');
        
        const horaInicioStr = inicio.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
        const horaFinStr = fin.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

        const fechaFormateada = fechaInicioStr === fechaFinStr 
          ? fechaInicioStr 
          : `Desde el ${fechaInicioStr} hasta el ${fechaFinStr}`;

        return {
          id: ev.id,
          titulo: ev.titulo,
          Fecha: fechaFormateada,
          Hora: `Desde las ${horaInicioStr} hasta las ${horaFinStr}`,
          ubicacion: ev.ubicacion,
          descripcion: ev.descripcion,
        };
      });

      console.log(JSON.stringify(eventosFormateados, null, 2));
      console.log('---------------------------------------\n');

      showMessage('Éxito', 'Evento guardado correctamente.');
      if (onClose) onClose();
    } catch (error) {
      console.error('Error al guardar:', error);
      showMessage(
        'Error',
        error instanceof Error ? error.message : 'Hubo un problema al guardar el evento.',
      );
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.sectionHeader}>Información General</Text>

        <Text style={styles.label}>Título del evento *</Text>
        <TextInput
          style={styles.input}
          accessibilityLabel="Título del evento, obligatorio"
          value={titulo}
          onChangeText={setTitulo}
          onFocus={cerrarTodosLosPickers}
          placeholder="Ej. Conferencia Tech"
          placeholderTextColor={colores.textoSuave}
        />

        <DateTimeField
          label="Fecha de inicio *"
          mode="date"
          value={dateInicioObj}
          displayText={textFechaInicio}
          open={showPickerFechaInicio}
          onOpen={abrirFechaInicio}
          onClose={() => setShowPickerFechaInicio(false)}
          onChange={onDateInicioChange}
        />

        <DateTimeField
          label="Fecha de fin *"
          mode="date"
          value={dateFinObj}
          displayText={textFechaFin}
          open={showPickerFechaFin}
          onOpen={abrirFechaFin}
          onClose={() => setShowPickerFechaFin(false)}
          onChange={onDateFinChange}
        />

        <DateTimeField
          label="Hora de inicio *"
          mode="time"
          value={startTimeObj}
          displayText={textHoraInicio}
          open={showPickerHoraInicio}
          onOpen={abrirHoraInicio}
          onClose={() => setShowPickerHoraInicio(false)}
          onChange={onStartTimeChange}
        />

        <DateTimeField
          label="Hora de fin *"
          mode="time"
          value={endTimeObj}
          displayText={textHoraFin}
          open={showPickerHoraFin}
          onOpen={abrirHoraFin}
          onClose={() => setShowPickerHoraFin(false)}
          onChange={onEndTimeChange}
        />

        <Text style={styles.sectionHeader}>Ubicación y Detalles</Text>

        <Text style={styles.label}>Aforo global *</Text>
        <TextInput
          style={[styles.input, aforoError ? styles.inputError : null]}
          accessibilityLabel="Aforo global, obligatorio"
          accessibilityHint="Introduce un entero entre 1 y 2.147.483.647"
          keyboardType="number-pad"
          value={aforoGlobal}
          onChangeText={(value) => {
            setAforoGlobal(value);
            setAforoError(value ? validarAforoGlobal(value) : null);
          }}
          onFocus={cerrarTodosLosPickers}
          placeholder="Ej. 500"
          placeholderTextColor={colores.textoSuave}
          maxLength={10}
        />
        {aforoError ? (
          <Text style={styles.validationError} accessibilityRole="alert">
            {aforoError}
          </Text>
        ) : null}

        <Text style={styles.label}>Plano del recinto (opcional)</Text>
        {planoSeleccionado ? (
          <>
            <Image
              source={{ uri: planoSeleccionado.uri }}
              style={styles.mapPreview}
              accessibilityLabel="Vista previa del plano del recinto"
              resizeMode="contain"
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Quitar plano seleccionado"
              style={styles.secondaryButton}
              onPress={() => {
                setPlanoSeleccionado(null);
                setPlanoError(null);
              }}
            >
              <Text style={styles.secondaryButtonText}>Quitar plano</Text>
            </Pressable>
          </>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Seleccionar plano del recinto"
            style={styles.secondaryButton}
            onPress={seleccionarPlano}
          >
            <Text style={styles.secondaryButtonText}>Seleccionar imagen</Text>
          </Pressable>
        )}
        {planoError ? (
          <Text style={styles.validationError} accessibilityRole="alert">
            {planoError}
          </Text>
        ) : null}

        <Text style={styles.label}>Ubicación *</Text>
        <TextInput
          style={styles.input}
          accessibilityLabel="Ubicación, obligatoria"
          value={ubicacion}
          onChangeText={setUbicacion}
          onFocus={cerrarTodosLosPickers}
          placeholder="Ej. Auditorio Principal"
          placeholderTextColor={colores.textoSuave}
        />

        <Text style={styles.label}>Descripción</Text>
        <TextInput
          style={[styles.input, styles.textArea]}
          accessibilityLabel="Descripción, opcional"
          value={descripcion}
          onChangeText={setDescripcion}
          onFocus={cerrarTodosLosPickers}
          placeholder="Añade detalles..."
          placeholderTextColor={colores.textoSuave}
          multiline
          numberOfLines={4}
        />

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Guardar evento"
          style={styles.submitButton}
          onPress={handleGuardarEvento}
          activeOpacity={0.8}
        >
          <Text style={styles.submitButtonText}>Guardar Evento</Text>
        </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, backgroundColor: colores.superficie, flexGrow: 1 },
  sectionHeader: { fontSize: 15, fontWeight: '700', color: colores.texto, marginTop: 6, marginBottom: 14, borderBottomWidth: 1, borderBottomColor: colores.borde, paddingBottom: 6 },
  label: { fontSize: 13, marginBottom: 6, fontWeight: '600', color: colores.textoSuave },
  input: { borderWidth: 1, borderColor: colores.bordeControl, borderRadius: 2, padding: 12, marginBottom: 16, fontSize: 15, backgroundColor: colores.superficieAlta, color: colores.texto },
  inputError: { borderColor: colores.peligro },
  validationError: { color: colores.peligro, fontSize: 12, marginTop: -12, marginBottom: 14 },
  mapPreview: { width: '100%', height: 180, backgroundColor: colores.superficieAlta, borderRadius: 2, marginBottom: 10 },
  secondaryButton: { borderWidth: 1, borderColor: colores.primario, paddingVertical: 11, paddingHorizontal: 14, borderRadius: 2, alignItems: 'center', marginBottom: 16 },
  secondaryButtonText: { color: colores.primario, fontSize: 14, fontFamily: fuentes.pixel },
  textArea: { height: 90, textAlignVertical: 'top' },
  submitButton: { backgroundColor: colores.primario, paddingVertical: 14, borderRadius: 2, alignItems: 'center', marginTop: 12, marginBottom: 20 },
  submitButtonText: { color: colores.sobreNeon, fontSize: 15, fontFamily: fuentes.pixel },
});