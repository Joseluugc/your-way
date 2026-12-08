import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import ValorarEventoModal from '../components/ValorarEventoModal';
import { CORREO_ALTA_ORGANIZADORES, enlaceAltaOrganizador } from '../domain/auth/altaOrganizador';
import { CLAVE_VALORAR_EVENTO, parsearAviso } from '../domain/gamification/valoracionPendiente';
import { useMembresia } from '../hooks/useMembresia';
import { useAuth } from '../providers/AuthProvider';

import { colores, fuentes } from '../theme';
/**
 * Única pantalla de un USER sin evento (Spec 09b, US-09b.2): escribir el código del evento o
 * escanear su QR. El rol en el evento lo decide el código (asistentes o staff).
 */
export default function UnirseEventoScreen() {
  const router = useRouter();
  const { perfil, logout } = useAuth();
  const { unirse, uniendose } = useMembresia();
  const [codigo, setCodigo] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Spec 14b (US-14b.5): aviso «Valora [título]» tras la finalización; se muestra una sola vez.
  const [aviso, setAviso] = useState(() => parsearAviso(localStorage.getItem(CLAVE_VALORAR_EVENTO)));
  const [valorando, setValorando] = useState(false);
  const [sinCorreo, setSinCorreo] = useState(false);

  /** «Enviar» y «Ahora no» borran la clave: el aviso no vuelve a salir. */
  function cerrarAviso() {
    localStorage.removeItem(CLAVE_VALORAR_EVENTO);
    setAviso(null);
    setValorando(false);
  }

  /** Alta de organizadores por correo: el equipo da el rol `ADMIN` a mano en Supabase. */
  async function escribirParaOrganizar() {
    setSinCorreo(false);
    try {
      await Linking.openURL(enlaceAltaOrganizador(perfil?.email ?? null));
    } catch (fallo) {
      console.warn('[Unirse] No se pudo abrir el correo.', fallo);
      setSinCorreo(true);
    }
  }

  async function enviar() {
    setError(null);
    setError(await unirse(codigo));
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <Text style={styles.titulo} accessibilityRole="header">
            Unirse a un evento
          </Text>
          <Text style={styles.texto}>
            {perfil ? `Hola, ${perfil.nombre}. ` : ''}
            Escribe el código o escanea el QR que te muestra la organización del evento.
          </Text>

          {aviso ? (
            <View style={styles.aviso} testID="aviso-valorar-evento">
              <Text style={styles.avisoTitulo}>Valora {aviso.titulo}</Text>
              <Text style={styles.avisoTexto}>El evento ha terminado. ¿Qué te ha parecido?</Text>
              <Pressable
                style={styles.botonPrincipal}
                onPress={() => setValorando(true)}
                accessibilityRole="button"
                accessibilityLabel={`Valorar ${aviso.titulo}`}
              >
                <Text style={styles.botonPrincipalTexto}>Valorar</Text>
              </Pressable>
              <Pressable
                style={styles.enlace}
                onPress={cerrarAviso}
                accessibilityRole="button"
                accessibilityLabel="Ahora no"
              >
                <Text style={styles.enlaceTexto}>Ahora no</Text>
              </Pressable>
            </View>
          ) : null}
          <ValorarEventoModal
            evento={aviso && valorando ? { id: aviso.eventoId, titulo: aviso.titulo, rol: aviso.rol } : null}
            onCerrar={cerrarAviso}
          />

          <Text style={styles.label}>Código del evento</Text>
          <TextInput
            style={styles.input}
            value={codigo}
            onChangeText={setCodigo}
            placeholder="Ej. ABC234"
            placeholderTextColor={colores.textoSuave}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            maxLength={12}
            returnKeyType="go"
            onSubmitEditing={() => void enviar()}
            accessibilityLabel="Código del evento, 6 letras o números"
          />

          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}

          <Pressable
            style={[styles.botonPrincipal, uniendose && styles.deshabilitado]}
            onPress={() => void enviar()}
            disabled={uniendose}
            accessibilityRole="button"
            accessibilityLabel="Unirse"
            accessibilityState={{ disabled: uniendose, busy: uniendose }}
          >
            {uniendose ? (
              <ActivityIndicator color={colores.sobreNeon} />
            ) : (
              <Text style={styles.botonPrincipalTexto}>Unirse</Text>
            )}
          </Pressable>

          <Pressable
            style={[styles.botonSecundario, uniendose && styles.deshabilitado]}
            onPress={() => router.push('/unirse-qr')}
            disabled={uniendose}
            accessibilityRole="button"
            accessibilityLabel="Escanear QR"
            accessibilityHint="Abre la cámara para leer el QR del evento"
          >
            <Text style={styles.botonSecundarioTexto}>Escanear QR</Text>
          </Pressable>

          <View style={styles.organizar}>
            <Text style={styles.organizarTexto}>¿Quieres organizar un evento?</Text>
            <Pressable
              onPress={() => void escribirParaOrganizar()}
              accessibilityRole="link"
              accessibilityLabel="Escríbenos para organizar un evento"
              accessibilityHint={`Abre el correo para escribir a ${CORREO_ALTA_ORGANIZADORES} desde el email de tu cuenta`}
              style={styles.enlace}
            >
              <Text style={styles.enlaceTexto}>Escríbenos</Text>
            </Pressable>
            {sinCorreo ? (
              <Text style={styles.error} accessibilityRole="alert">
                No se pudo abrir el correo. Escribe a {CORREO_ALTA_ORGANIZADORES} desde el email de tu cuenta.
              </Text>
            ) : null}
          </View>

          <Pressable
            onPress={() => void logout()}
            accessibilityRole="button"
            accessibilityLabel="Cerrar sesión"
            style={styles.enlace}
          >
            <Text style={styles.enlaceTexto}>Cerrar sesión</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colores.superficie },
  flex: { flex: 1 },
  container: { padding: 24, flexGrow: 1, justifyContent: 'center' },
  titulo: { fontSize: 22, fontFamily: fuentes.pixel, color: colores.primario, textAlign: 'center', marginBottom: 8 },
  texto: { fontSize: 15, color: colores.textoSuave, textAlign: 'center', marginBottom: 24 },
  label: { fontSize: 13, marginBottom: 6, fontWeight: '600', color: colores.textoSuave },
  input: { borderWidth: 1, borderColor: colores.bordeControl, borderRadius: 8, padding: 12, marginBottom: 12, fontSize: 20, letterSpacing: 3, backgroundColor: colores.superficieAlta, color: colores.texto },
  error: { color: colores.peligro, fontSize: 14, marginBottom: 12 },
  botonPrincipal: { backgroundColor: colores.primario, paddingVertical: 14, borderRadius: 8, alignItems: 'center', marginTop: 4 },
  botonPrincipalTexto: { color: colores.sobreNeon, fontSize: 15, fontWeight: '700' },
  botonSecundario: { borderWidth: 1, borderColor: colores.primario, paddingVertical: 14, borderRadius: 8, alignItems: 'center', marginTop: 12 },
  botonSecundarioTexto: { color: colores.primario, fontSize: 15, fontWeight: '700' },
  deshabilitado: { opacity: 0.6 },
  enlace: { paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  enlaceTexto: { color: colores.primario, fontSize: 14, fontWeight: '600' },
  organizar: { borderTopWidth: 1, borderColor: colores.borde, marginTop: 20, paddingTop: 12, alignItems: 'center' },
  organizarTexto: { fontSize: 14, color: colores.textoSuave },
  aviso: { borderWidth: 1, borderColor: colores.borde, backgroundColor: colores.superficieAlta, borderRadius: 8, padding: 16, marginBottom: 24 },
  avisoTitulo: { fontSize: 17, fontFamily: fuentes.pixel, color: colores.texto, marginBottom: 4 },
  avisoTexto: { fontSize: 15, color: colores.textoSuave, marginBottom: 8 },
});
