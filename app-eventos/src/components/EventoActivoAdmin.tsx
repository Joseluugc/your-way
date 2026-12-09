import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import CodigoEventoQr from './CodigoEventoQr';

import { colores, fuentes } from '../theme';
/** Lo que necesita el bloque del evento activo. */
export interface EventoConCodigos {
  id: string;
  titulo: string;
  codigo: string | null;
  codigo_staff: string | null;
  aforo_global: number;
  abierto_at: string | null;
}

interface Props {
  evento: EventoConCodigos;
  /** Pide confirmación y finaliza el evento (lo gestiona el dashboard). */
  onFinalizar: () => void;
  finalizando: boolean;
  onAbrir: () => void;
  abriendo: boolean;
}

/**
 * Evento activo del ADMIN en el dashboard (Spec 09b, US-09b.1, US-09b.3, US-09b.4): los dos QR
 * y los botones de abrir y finalizar. Los QR salen de SQLite y se ven sin red. Los miembros y su
 * rol están en la pestaña «Miembros» (`MiembrosScreen`).
 */
export default function EventoActivoAdmin({
  evento,
  onFinalizar,
  finalizando,
  onAbrir,
  abriendo,
}: Props) {
  return (
    <View style={styles.bloque}>
      <Text style={styles.titulo} accessibilityRole="header">
        {evento.titulo}
      </Text>

      <View style={styles.qrs}>
        {evento.codigo ? <CodigoEventoQr titulo="QR para asistentes" codigo={evento.codigo} /> : null}
        {evento.codigo_staff ? <CodigoEventoQr titulo="QR para staff" codigo={evento.codigo_staff} /> : null}
      </View>

      {evento.abierto_at === null ? (
        <View style={styles.preparacion}>
          <Text style={styles.avisoPreparacion}>Evento en preparación</Text>
          <Pressable
            onPress={onAbrir}
            disabled={abriendo}
            accessibilityRole="button"
            accessibilityLabel="Abrir evento"
            accessibilityState={{ disabled: abriendo, busy: abriendo }}
            style={[styles.botonAbrir, abriendo && styles.deshabilitado]}
          >
            {abriendo ? (
              <ActivityIndicator color={colores.sobreNeon} />
            ) : (
              <Text style={styles.botonAbrirTexto}>Abrir evento</Text>
            )}
          </Pressable>
        </View>
      ) : null}

      <Text style={styles.nota}>Los miembros y sus roles están en la pestaña «Miembros».</Text>

      <Pressable
        onPress={onFinalizar}
        disabled={finalizando}
        accessibilityRole="button"
        accessibilityLabel="Finalizar evento"
        accessibilityHint="Los códigos dejan de servir y todos los miembros salen del evento"
        accessibilityState={{ disabled: finalizando, busy: finalizando }}
        style={[styles.botonFinalizar, finalizando && styles.deshabilitado]}
      >
        {finalizando ? (
          <ActivityIndicator color={colores.sobreNeon} />
        ) : (
          <Text style={styles.botonFinalizarTexto}>Finalizar evento</Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bloque: { marginBottom: 24, gap: 16 },
  titulo: { fontSize: 18, fontFamily: fuentes.pixel, color: colores.texto },
  nota: { color: colores.textoSuave, fontSize: 14 },
  qrs: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  botonFinalizar: { backgroundColor: colores.peligro, paddingVertical: 14, borderRadius: 2, alignItems: 'center' },
  botonFinalizarTexto: { color: colores.sobreNeon, fontSize: 15, fontWeight: '700' },
  preparacion: { gap: 8 },
  avisoPreparacion: { color: colores.aviso, fontSize: 14, fontWeight: '600' },
  botonAbrir: { backgroundColor: colores.primario, paddingVertical: 14, borderRadius: 2, alignItems: 'center' },
  botonAbrirTexto: { color: colores.sobreNeon, fontSize: 15, fontWeight: '700' },
  deshabilitado: { opacity: 0.6 },
});
