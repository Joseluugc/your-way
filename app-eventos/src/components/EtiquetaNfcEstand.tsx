import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  describirEstadoEtiqueta,
  type EstadoEtiquetaEstand,
} from '../domain/nfc/etiquetaEstand';
import { useEtiquetaEstand } from '../hooks/useEtiquetaEstand';
import { confirmAction } from '../utils/dialogs';

const COLORS = {
  primary: '#13695F',
  text: '#1D2B28',
  muted: '#5A6A64',
  border: '#D6E0DD',
  surface: '#FFFFFF',
  success: '#1E7B3A',
  successBg: '#E6F4EA',
  warning: '#8A4F00',
  warningBg: '#FFF4E0',
  danger: '#B3261E',
  dangerBg: '#FCE8E6',
};

/** Color del estado: el texto también lo dice, el color no es el único aviso. */
function colorEstado(estado: EstadoEtiquetaEstand): string {
  switch (estado.estado) {
    case 'ASIGNADA':
      return COLORS.success;
    case 'PENDIENTE':
      return COLORS.warning;
    case 'RECHAZADA':
      return COLORS.danger;
    case 'SIN_ETIQUETA':
      return COLORS.muted;
  }
}

interface Props {
  eventoId: string;
  standId: string;
}

/**
 * Bloque «Etiqueta NFC» de la ficha del estand (Spec 16): estado de la pegatina y botones para
 * asignarla, cambiarla o quitarla, sin red. Solo lo pinta el mapa para quien gestiona el evento
 * (`STAFF` y `ADMIN` organizador); la autorización real es la RLS al sincronizar.
 */
export default function EtiquetaNfcEstand({ eventoId, standId }: Props) {
  const etiqueta = useEtiquetaEstand(eventoId, standId);
  const { estado, disponibilidad, leyendo, respuesta } = etiqueta;
  const tieneActiva = estado?.estado === 'ASIGNADA' || estado?.estado === 'PENDIENTE';
  const puedeLeer = disponibilidad === 'READY' && !leyendo && estado !== null;
  const texto = estado ? describirEstadoEtiqueta(estado) : null;

  const alPulsarAsignar = () => {
    if (!tieneActiva) {
      void etiqueta.asignar();
      return;
    }
    confirmAction(
      'Cambiar la etiqueta NFC',
      'La pegatina actual dejará de servir para sellar este estand.',
      'Cambiar',
      () => void etiqueta.asignar(),
    );
  };

  const alPulsarQuitar = () => {
    confirmAction(
      'Quitar la etiqueta NFC',
      'Los asistentes no podrán sellar este estand hasta que le asignes otra pegatina.',
      'Quitar',
      () => void etiqueta.quitar(),
    );
  };

  return (
    <View style={styles.bloque} accessibilityLabel="Etiqueta NFC del estand">
      <Text style={styles.titulo} accessibilityRole="header">
        Etiqueta NFC
      </Text>
      {estado && texto ? (
        <>
          <Text style={[styles.estado, { color: colorEstado(estado) }]}>{texto.titulo}</Text>
          <Text style={styles.detalle}>{texto.detalle}</Text>
        </>
      ) : (
        <ActivityIndicator color={COLORS.primary} accessibilityLabel="Cargando la etiqueta del estand" />
      )}

      {disponibilidad === 'UNSUPPORTED' && (
        <Text style={styles.detalle}>Este móvil no tiene NFC: asigna la pegatina desde otro móvil.</Text>
      )}
      {disponibilidad === 'DISABLED' && (
        <Text style={styles.detalle}>Activa el NFC en los ajustes del móvil para asignar la pegatina.</Text>
      )}

      <View style={styles.acciones}>
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Después, acerca la pegatina del estand al móvil"
          accessibilityState={{ disabled: !puedeLeer, busy: leyendo }}
          disabled={!puedeLeer}
          onPress={alPulsarAsignar}
          style={[styles.botonPrimario, !puedeLeer && styles.desactivado]}
        >
          <Text style={styles.textoPrimario}>
            {leyendo ? 'Acerca la pegatina…' : tieneActiva ? 'Cambiar etiqueta' : 'Asignar etiqueta NFC'}
          </Text>
        </Pressable>
        {leyendo && Platform.OS === 'android' ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void etiqueta.cancelar()}
            style={styles.botonSecundario}
          >
            <Text style={styles.textoSecundario}>Cancelar</Text>
          </Pressable>
        ) : null}
        {tieneActiva && !leyendo ? (
          <Pressable accessibilityRole="button" onPress={alPulsarQuitar} style={styles.botonSecundario}>
            <Text style={styles.textoSecundario}>Quitar etiqueta</Text>
          </Pressable>
        ) : null}
      </View>

      {respuesta ? (
        <View
          accessibilityLiveRegion="polite"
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
        >
          <Text style={styles.respuestaTitulo}>
            {respuesta.icono} {respuesta.titulo}
          </Text>
          <Text style={styles.detalle}>{respuesta.mensaje}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bloque: {
    gap: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    padding: 12,
    backgroundColor: COLORS.surface,
  },
  titulo: { fontSize: 15, fontWeight: '700', color: COLORS.text },
  estado: { fontSize: 15, fontWeight: '600' },
  detalle: { fontSize: 14, color: COLORS.muted },
  acciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  botonPrimario: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textoPrimario: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  botonSecundario: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textoSecundario: { color: COLORS.primary, fontSize: 15, fontWeight: '600' },
  desactivado: { opacity: 0.5 },
  respuesta: { borderRadius: 8, padding: 10, gap: 2 },
  respuestaTitulo: { fontSize: 15, fontWeight: '700', color: COLORS.text },
});
