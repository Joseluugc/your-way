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
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMembresia } from '../hooks/useMembresia';
import { useAuth } from '../providers/AuthProvider';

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

          <Text style={styles.label}>Código del evento</Text>
          <TextInput
            style={styles.input}
            value={codigo}
            onChangeText={setCodigo}
            placeholder="Ej. ABC234"
            placeholderTextColor="#5A6A64"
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
              <ActivityIndicator color="#FFFFFF" />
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
  safeArea: { flex: 1, backgroundColor: '#FFFFFF' },
  flex: { flex: 1 },
  container: { padding: 24, flexGrow: 1, justifyContent: 'center' },
  titulo: { fontSize: 26, fontWeight: '800', color: '#13695F', textAlign: 'center', marginBottom: 8 },
  texto: { fontSize: 15, color: '#304A44', textAlign: 'center', marginBottom: 24 },
  label: { fontSize: 13, marginBottom: 6, fontWeight: '600', color: '#304A44' },
  input: { borderWidth: 1, borderColor: '#7E8E88', borderRadius: 8, padding: 12, marginBottom: 12, fontSize: 20, letterSpacing: 3, backgroundColor: '#F8FAF9', color: '#173A35' },
  error: { color: '#B3261E', fontSize: 14, marginBottom: 12 },
  botonPrincipal: { backgroundColor: '#13695F', paddingVertical: 14, borderRadius: 8, alignItems: 'center', marginTop: 4 },
  botonPrincipalTexto: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  botonSecundario: { borderWidth: 1, borderColor: '#13695F', paddingVertical: 14, borderRadius: 8, alignItems: 'center', marginTop: 12 },
  botonSecundarioTexto: { color: '#13695F', fontSize: 15, fontWeight: '700' },
  deshabilitado: { opacity: 0.6 },
  enlace: { paddingVertical: 14, alignItems: 'center', marginTop: 8 },
  enlaceTexto: { color: '#13695F', fontSize: 14, fontWeight: '600' },
});
