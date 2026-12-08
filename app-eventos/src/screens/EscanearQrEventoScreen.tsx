import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MENSAJE_SIN_PERMISO_CAMARA } from '../domain/eventos/membresia';
import { useMembresia } from '../hooks/useMembresia';
import { showMessage } from '../utils/dialogs';

import { colores, fuentes } from '../theme';
/**
 * Escáner del QR del evento (Spec 09b, US-09b.2, TASK-32). Lee `your-way://unirse?codigo=…` y se
 * une con `useMembresia`. Solo se procesa el primer QR leído: mientras se une o se muestra un
 * error, la cámara deja de escanear. Sin permiso de cámara vuelve al campo de código.
 * La cámara solo funciona en dispositivo físico con development build.
 */
export default function EscanearQrEventoScreen() {
  const router = useRouter();
  const [permiso, pedirPermiso] = useCameraPermissions();
  const { unirseConQr } = useMembresia();
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // La cámara puede notificar el mismo QR varias veces antes de que se aplique el estado.
  const leido = useRef(false);
  const permisoPedido = useRef(false);

  useEffect(() => {
    if (!permiso || permiso.granted) return;
    if (permiso.canAskAgain && !permisoPedido.current) {
      permisoPedido.current = true;
      void pedirPermiso();
      return;
    }
    showMessage('Escanear QR', MENSAJE_SIN_PERMISO_CAMARA);
    router.back();
  }, [permiso, pedirPermiso, router]);

  async function alLeer({ data }: BarcodeScanningResult) {
    if (leido.current) return;
    leido.current = true;
    setProcesando(true);
    // Si se une, la navegación cambia sola a las pestañas (Stack.Protected) y `leido` sigue
    // activo hasta que la pantalla desaparece. Con un error se espera a "Volver a escanear".
    const mensaje = await unirseConQr(data);
    setProcesando(false);
    setError(mensaje);
  }

  function volverAEscanear() {
    setError(null);
    leido.current = false;
  }

  const escaneando = !procesando && error === null;

  return (
    <SafeAreaView style={styles.safeArea}>
      <Text style={styles.titulo} accessibilityRole="header">
        Escanear QR del evento
      </Text>

      <View style={styles.visor}>
        {permiso?.granted ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={escaneando ? (resultado) => void alLeer(resultado) : undefined}
            accessibilityLabel="Visor de la cámara. Apunta al QR del evento."
          />
        ) : (
          <ActivityIndicator color={colores.sobreNeon} accessibilityLabel="Pidiendo permiso de cámara" />
        )}
        {procesando ? (
          <View style={styles.capa}>
            <ActivityIndicator size="large" color={colores.sobreNeon} accessibilityLabel="Uniéndote al evento" />
          </View>
        ) : null}
      </View>

      {error ? (
        <View style={styles.panelError}>
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
          <Pressable
            onPress={volverAEscanear}
            accessibilityRole="button"
            accessibilityLabel="Volver a escanear"
            style={styles.botonPrincipal}
          >
            <Text style={styles.botonPrincipalTexto}>Volver a escanear</Text>
          </Pressable>
        </View>
      ) : (
        <Text style={styles.ayuda}>Apunta al QR que te muestra la organización del evento.</Text>
      )}

      <Pressable
        onPress={() => router.back()}
        accessibilityRole="button"
        accessibilityLabel="Escribir el código"
        style={styles.enlace}
      >
        <Text style={styles.enlaceTexto}>Escribir el código</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colores.superficie, padding: 24 },
  titulo: { fontSize: 22, fontFamily: fuentes.pixel, color: colores.primario, textAlign: 'center', marginBottom: 16 },
  visor: { flex: 1, borderRadius: 12, overflow: 'hidden', backgroundColor: colores.primario, alignItems: 'center', justifyContent: 'center' },
  capa: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(23, 58, 53, 0.6)', alignItems: 'center', justifyContent: 'center' },
  ayuda: { fontSize: 15, color: colores.textoSuave, textAlign: 'center', marginTop: 16 },
  panelError: { marginTop: 16, gap: 12 },
  error: { color: colores.peligro, fontSize: 15, textAlign: 'center' },
  botonPrincipal: { backgroundColor: colores.primario, paddingVertical: 14, borderRadius: 8, alignItems: 'center' },
  botonPrincipalTexto: { color: colores.sobreNeon, fontSize: 15, fontWeight: '700' },
  enlace: { paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  enlaceTexto: { color: colores.primario, fontSize: 15, fontWeight: '600' },
});
