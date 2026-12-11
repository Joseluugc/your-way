import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  describirEstadoEtiqueta,
  type EstadoEtiquetaEstand,
  type RespuestaAsignacion,
  type TipoPunto,
} from '../domain/nfc/etiquetaEstand';
import type { NfcAvailability } from '../domain/nfc/nfcReader';
import { finalUid } from '../domain/nfc/vincularPulsera';
import { useEtiquetaEstand, useEtiquetaEstandNuevo } from '../hooks/useEtiquetaEstand';
import { confirmAction } from '../utils/dialogs';

import { colores, fuentes } from '../theme';
const COLORS = {
  primary: colores.primario,
  text: colores.texto,
  muted: colores.textoSuave,
  border: colores.borde,
  surface: colores.superficie,
  success: colores.exito,
  successBg: colores.superficieAlta,
  warning: colores.aviso,
  warningBg: colores.superficieAlta,
  danger: colores.peligro,
  dangerBg: colores.superficieAlta,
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
  /** Id del estand o, con `tipo` `SALA`, de la sala. */
  standId: string;
  /** Spec 17: pegatina de una sala. Por defecto, de un estand. */
  tipo?: TipoPunto;
}

/**
 * Bloque «Etiqueta NFC» de la ficha del estand (Spec 16): estado de la pegatina y botones para
 * asignarla, cambiarla o quitarla, sin red. Solo lo pinta el mapa para quien gestiona el evento
 * (`STAFF` y `ADMIN` organizador); la autorización real es la RLS al sincronizar.
 */
export default function EtiquetaNfcEstand({ eventoId, standId, tipo = 'STAND' }: Props) {
  const etiqueta = useEtiquetaEstand(eventoId, standId, tipo);
  const { estado } = etiqueta;
  const texto = estado ? describirEstadoEtiqueta(estado, tipo) : null;
  const sala = tipo === 'SALA';

  return (
    <BloqueEtiqueta
      estado={estado && texto ? { ...texto, color: colorEstado(estado) } : null}
      tieneActiva={estado?.estado === 'ASIGNADA' || estado?.estado === 'PENDIENTE'}
      disponibilidad={etiqueta.disponibilidad}
      leyendo={etiqueta.leyendo}
      respuesta={etiqueta.respuesta}
      onAsignar={() => void etiqueta.asignar()}
      onCambiar={() =>
        confirmAction(
          'Cambiar la etiqueta NFC',
          sala
            ? 'La pegatina actual dejará de servir para los logros de esta sala.'
            : 'La pegatina actual dejará de servir para sellar este estand.',
          'Cambiar',
          () => void etiqueta.asignar(),
        )
      }
      onQuitar={() =>
        confirmAction(
          'Quitar la etiqueta NFC',
          sala
            ? 'Los asistentes no podrán conseguir los logros de esta sala hasta que le asignes otra pegatina.'
            : 'Los asistentes no podrán sellar este estand hasta que le asignes otra pegatina.',
          'Quitar',
          () => void etiqueta.quitar(),
        )
      }
      onCancelar={() => void etiqueta.cancelar()}
    />
  );
}

interface PropsNuevo {
  eventoId: string;
  /** UID leído en el borrador, o `null`. */
  uid: string | null;
  onCambiar: (uid: string | null) => void;
}

/**
 * «Etiqueta NFC» en el formulario de un estand nuevo: lee y comprueba la pegatina, que se asigna
 * al guardar el estand. Mientras no se guarda no cambia nada en el móvil.
 */
export function EtiquetaNfcEstandNuevo({ eventoId, uid, onCambiar }: PropsNuevo) {
  const etiqueta = useEtiquetaEstandNuevo(eventoId, onCambiar);
  const estado = uid
    ? {
        titulo: `Etiqueta ${finalUid(uid)}`,
        detalle: 'Se asignará a este estand al guardarlo.',
        color: COLORS.warning,
      }
    : { ...describirEstadoEtiqueta({ estado: 'SIN_ETIQUETA' }), color: COLORS.muted };

  return (
    <BloqueEtiqueta
      estado={estado}
      tieneActiva={uid !== null}
      disponibilidad={etiqueta.disponibilidad}
      leyendo={etiqueta.leyendo}
      respuesta={etiqueta.respuesta}
      onAsignar={() => void etiqueta.asignar()}
      onCambiar={() => void etiqueta.asignar()}
      onQuitar={etiqueta.quitar}
      onCancelar={() => void etiqueta.cancelar()}
    />
  );
}

interface PropsBloque {
  /** `null` mientras se carga. */
  estado: { titulo: string; detalle: string; color: string } | null;
  tieneActiva: boolean;
  disponibilidad: NfcAvailability | 'CHECKING';
  leyendo: boolean;
  respuesta: RespuestaAsignacion | null;
  onAsignar: () => void;
  onCambiar: () => void;
  onQuitar: () => void;
  onCancelar: () => void;
}

function BloqueEtiqueta({
  estado,
  tieneActiva,
  disponibilidad,
  leyendo,
  respuesta,
  onAsignar,
  onCambiar,
  onQuitar,
  onCancelar,
}: PropsBloque) {
  const puedeLeer = disponibilidad === 'READY' && !leyendo && estado !== null;

  return (
    <View style={styles.bloque} accessibilityLabel="Etiqueta NFC del estand">
      <Text style={styles.titulo} accessibilityRole="header">
        Etiqueta NFC
      </Text>
      {estado ? (
        <>
          <Text style={[styles.estado, { color: estado.color }]}>{estado.titulo}</Text>
          <Text style={styles.detalle}>{estado.detalle}</Text>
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
          accessibilityLabel={tieneActiva ? 'Cambiar la etiqueta NFC del estand' : 'Asignar etiqueta NFC al estand'}
          accessibilityHint="Después, acerca la pegatina del estand al móvil"
          accessibilityState={{ disabled: !puedeLeer, busy: leyendo }}
          disabled={!puedeLeer}
          onPress={tieneActiva ? onCambiar : onAsignar}
          style={[styles.botonPrimario, !puedeLeer && styles.desactivado]}
        >
          <Text style={styles.textoPrimario}>
            {leyendo ? 'Acerca la pegatina…' : tieneActiva ? 'Cambiar etiqueta' : 'Asignar etiqueta NFC'}
          </Text>
        </Pressable>
        {leyendo && Platform.OS === 'android' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancelar la lectura de la pegatina"
            onPress={onCancelar} style={styles.botonSecundario}>
            <Text style={styles.textoSecundario}>Cancelar</Text>
          </Pressable>
        ) : null}
        {tieneActiva && !leyendo ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Quitar la etiqueta NFC del estand"
            onPress={onQuitar} style={styles.botonSecundario}>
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
    borderRadius: 2,
    padding: 12,
    backgroundColor: COLORS.surface,
  },
  titulo: { fontSize: 15, fontFamily: fuentes.pixel, color: COLORS.text },
  estado: { fontSize: 15, fontWeight: '600' },
  detalle: { fontSize: 14, color: COLORS.muted },
  acciones: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  botonPrimario: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 2,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textoPrimario: { color: colores.sobreNeon, fontSize: 15, fontWeight: '600' },
  botonSecundario: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textoSecundario: { color: COLORS.primary, fontSize: 15, fontWeight: '600' },
  desactivado: { opacity: 0.5 },
  respuesta: { borderRadius: 2, padding: 10, gap: 2 },
  respuestaTitulo: { fontSize: 15, fontFamily: fuentes.pixel, color: COLORS.text },
});
