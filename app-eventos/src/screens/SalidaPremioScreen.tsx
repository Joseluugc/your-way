import { router } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { TonoPremio, VistaPremio } from '../domain/gamification/premios';
import { useSalidaPremio } from '../hooks/useSalidaPremio';

import { colores, fuentes } from '../theme';
/** Icono y borde por tono: el resultado nunca depende solo del color (también hay texto). */
const TONO: Record<TonoPremio, { icono: string; color: string }> = {
  ok: { icono: '✓', color: colores.textoSuave },
  aviso: { icono: '!', color: colores.aviso },
  error: { icono: '✕', color: colores.peligro },
};

function volver() {
  if (router.canGoBack()) router.back();
  else router.replace('/puertas');
}

/**
 * Escaneo de salida y entrega del premio (Spec 12, US-12.7; TASK-44). Solo para el `STAFF` del
 * evento y el `ADMIN` organizador (ruta protegida en `_layout.tsx` y comprobación en el hook).
 */
export default function SalidaPremioScreen() {
  const salida = useSalidaPremio();

  return (
    <SafeAreaView style={styles.pantalla}>
      <View style={styles.cabecera}>
        <Pressable accessibilityRole="button" accessibilityLabel="Volver" onPress={volver} hitSlop={8}>
          <Text style={styles.enlace}>‹ Volver</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.contenido}>
        <Text style={styles.titulo} accessibilityRole="header">
          Salida y premios
        </Text>

        {!salida.puedeUsar ? (
          <Text style={styles.texto}>Solo el staff del evento o el ADMIN organizador pueden entregar premios.</Text>
        ) : (
          <>
            <Text style={styles.texto}>
              Escanea la pulsera del asistente para ver cuánto ha completado y entregarle su premio. Cada persona
              recibe un solo premio.
            </Text>
            {!salida.conectado ? (
              <Text style={styles.sinRed} accessibilityRole="alert">
                Sin conexión: puedes identificar la pulsera, pero necesitas conexión para entregar el premio.
              </Text>
            ) : null}

            {salida.ocupado === 'leyendo' ? (
              <View style={styles.leyendo}>
                <ActivityIndicator color={colores.texto} />
                <Text style={styles.texto} accessibilityLiveRegion="polite">
                  Acerca la pulsera al móvil…
                </Text>
                <Boton etiqueta="Cancelar" onPress={salida.cancelar} />
              </View>
            ) : (
              <Boton
                etiqueta={salida.persona ? 'Escanear otra pulsera' : 'Escanear pulsera'}
                principal
                desactivado={salida.ocupado !== null}
                onPress={() => void salida.escanear()}
              />
            )}

            {salida.persona ? (
              <View style={styles.ficha}>
                <Text style={styles.etiqueta}>Asistente</Text>
                <Text style={styles.nombre}>{salida.persona.name}</Text>
                {salida.ocupado === 'consultando' ? (
                  <ActivityIndicator color={colores.texto} accessibilityLabel="Consultando el premio" />
                ) : null}
                {salida.vistaConsulta && !salida.resultado ? <Resultado vista={salida.vistaConsulta} /> : null}
                {salida.resultado ? <Resultado vista={salida.resultado} /> : null}
                {salida.puedeEntregar ? (
                  <Boton
                    etiqueta={salida.ocupado === 'entregando' ? 'Entregando…' : 'Entregar premio'}
                    principal
                    desactivado={salida.ocupado !== null}
                    onPress={() => void salida.entregar()}
                  />
                ) : null}
                {!salida.vistaConsulta && salida.ocupado === null ? (
                  <Boton etiqueta="Consultar premio" onPress={salida.reintentarConsulta} />
                ) : null}
              </View>
            ) : null}

            {salida.aviso ? (
              <Text style={styles.aviso} accessibilityRole="alert">
                {salida.aviso}
              </Text>
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Resultado({ vista }: { vista: VistaPremio }) {
  const tono = TONO[vista.tono];
  return (
    <View
      accessible
      accessibilityLabel={`${vista.titulo}. ${vista.detalle}`}
      accessibilityLiveRegion="polite"
      style={[styles.resultado, { borderColor: tono.color }]}
    >
      <Text style={[styles.icono, { color: tono.color }]} importantForAccessibility="no-hide-descendants">
        {tono.icono}
      </Text>
      <View style={styles.resultadoTexto}>
        <Text style={[styles.resultadoTitulo, { color: tono.color }]}>{vista.titulo}</Text>
        <Text style={styles.texto}>{vista.detalle}</Text>
      </View>
    </View>
  );
}

function Boton({
  etiqueta,
  onPress,
  principal = false,
  desactivado = false,
}: {
  etiqueta: string;
  onPress: () => void;
  principal?: boolean;
  desactivado?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={etiqueta}
      accessibilityState={{ disabled: desactivado }}
      disabled={desactivado}
      onPress={onPress}
      style={[principal ? styles.botonPrincipal : styles.botonSecundario, desactivado && styles.desactivado]}
    >
      <Text style={principal ? styles.botonPrincipalTexto : styles.botonSecundarioTexto}>{etiqueta}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pantalla: { flex: 1, backgroundColor: colores.superficie },
  cabecera: { paddingHorizontal: 20, paddingTop: 8 },
  enlace: { color: colores.primario, fontSize: 16, fontWeight: '600' },
  contenido: { gap: 16, padding: 20 },
  titulo: { color: colores.texto, fontSize: 22, fontFamily: fuentes.pixel },
  texto: { color: colores.textoSuave, fontSize: 15 },
  sinRed: { backgroundColor: colores.superficieAlta, borderRadius: 8, color: colores.aviso, fontSize: 14, padding: 10 },
  leyendo: { alignItems: 'center', gap: 12 },
  ficha: { borderColor: colores.borde, borderRadius: 12, borderWidth: 1, gap: 12, padding: 16 },
  etiqueta: { color: colores.textoSuave, fontSize: 13, fontWeight: '600' },
  nombre: { color: colores.texto, fontSize: 22, fontWeight: '800' },
  resultado: { alignItems: 'center', borderRadius: 10, borderWidth: 2, flexDirection: 'row', gap: 12, padding: 12 },
  icono: { fontSize: 32, fontWeight: '800' },
  resultadoTexto: { flex: 1, gap: 4 },
  resultadoTitulo: { fontSize: 18, fontFamily: fuentes.pixel },
  aviso: { color: colores.peligro, fontSize: 15 },
  botonPrincipal: { alignItems: 'center', backgroundColor: colores.primario, borderRadius: 10, paddingVertical: 16 },
  botonPrincipalTexto: { color: colores.sobreNeon, fontSize: 17, fontWeight: '700' },
  botonSecundario: {
    alignItems: 'center',
    backgroundColor: colores.superficie,
    borderColor: colores.bordeControl,
    borderRadius: 10,
    borderWidth: 2,
    paddingVertical: 14,
  },
  botonSecundarioTexto: { color: colores.texto, fontSize: 17, fontWeight: '700' },
  desactivado: { opacity: 0.5 },
});
