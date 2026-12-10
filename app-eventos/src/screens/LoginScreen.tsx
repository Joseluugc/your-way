import { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../providers/AuthProvider';

import { colores, fuentes, tamanos } from '../theme';
import EntradaAnimada from '../components/ui/EntradaAnimada';

const LOGO = require('../../assets/images/logo.png');
type Modo = 'entrar' | 'registro';

/**
 * Cuentas demo de supabase/seed_auth.sql. Solo se usan en desarrollo (`__DEV__`).
 * Entre paréntesis, el rol global (ADMIN) o el rol en el evento demo `YWDEMO`.
 */
const CONTRASENA_DEMO = 'yourway-demo';
const CUENTAS_DEMO = [
  { etiqueta: 'Entrar como Elena (ADMIN)', email: 'elena.navarro@yourway.demo' },
  { etiqueta: 'Entrar como Ana (ATTENDEE)', email: 'ana.gomez@yourway.demo' },
  { etiqueta: 'Entrar como María (VIP)', email: 'maria.lopez@yourway.demo' },
  { etiqueta: 'Entrar como Carlos (EXHIBITOR)', email: 'carlos.ruiz@yourway.demo' },
  { etiqueta: 'Entrar como Irene (ADMIN, sin evento)', email: 'irene.vargas@yourway.demo' },
  { etiqueta: 'Entrar como Hugo (sin evento)', email: 'hugo.prieto@yourway.demo' },
  { etiqueta: 'Entrar como Nora (sin evento)', email: 'nora.sanchez@yourway.demo' },
] as const;

export default function LoginScreen() {
  const { login, register, aviso } = useAuth();
  const [modo, setModo] = useState<Modo>('entrar');
  const [nombre, setNombre] = useState('');
  const [apellidos, setApellidos] = useState('');
  const [telefono, setTelefono] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const registro = modo === 'registro';

  async function ejecutar(operacion: () => Promise<string | null>) {
    setEnviando(true);
    setError(null);
    try {
      setError(await operacion());
    } finally {
      setEnviando(false);
    }
  }

  function enviar() {
    void ejecutar(() => (registro ? register({ nombre, apellidos, telefono, email, password }) : login(email, password)));
  }

  function cambiarModo() {
    setModo(registro ? 'entrar' : 'registro');
    setError(null);
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          {/* Spec 18: logotipo arcade que entra con un muelle. */}
          <EntradaAnimada desde={16}>
            <Image source={LOGO} style={styles.logo} resizeMode="contain" accessible={false} />
            <Text style={styles.titulo} accessibilityRole="header">
              Your Way
            </Text>
          </EntradaAnimada>
          <Text style={styles.subtitulo}>{registro ? 'Crea tu cuenta' : 'Inicia sesión'}</Text>

          {aviso ? (
            <Text style={styles.aviso} accessibilityLiveRegion="polite">
              {aviso}
            </Text>
          ) : null}

          {registro ? (
            <>
              <Text style={styles.label}>Nombre</Text>
              <TextInput
                style={styles.input}
                value={nombre}
                onChangeText={setNombre}
                autoComplete="name"
                textContentType="name"
                accessibilityLabel="Nombre, obligatorio"
              />
              <Text style={styles.label}>Apellidos</Text>
              <TextInput
                style={styles.input}
                value={apellidos}
                onChangeText={setApellidos}
                autoComplete="name-family"
                textContentType="familyName"
                accessibilityLabel="Apellidos, obligatorio"
              />
              <Text style={styles.label}>Teléfono</Text>
              <TextInput
                style={styles.input}
                value={telefono}
                onChangeText={setTelefono}
                autoComplete="tel"
                keyboardType="phone-pad"
                textContentType="telephoneNumber"
                accessibilityLabel="Teléfono, obligatorio"
                accessibilityHint="De 9 a 15 cifras; puedes empezar por el prefijo con +"
              />
            </>
          ) : null}

          <Text style={styles.label}>Correo</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            accessibilityLabel={registro ? "Correo, obligatorio" : "Correo"}
          />

          <Text style={styles.label}>Contraseña</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete={registro ? 'new-password' : 'current-password'}
            textContentType={registro ? 'newPassword' : 'password'}
            accessibilityLabel="Contraseña, mínimo 6 caracteres"
            onSubmitEditing={enviar}
          />

          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}

          <Pressable
            style={[styles.botonPrincipal, enviando && styles.deshabilitado]}
            onPress={enviar}
            disabled={enviando}
            accessibilityRole="button"
            accessibilityLabel={registro ? 'Crear cuenta' : 'Entrar'}
            accessibilityState={{ disabled: enviando, busy: enviando }}
          >
            {enviando ? (
              <ActivityIndicator color={colores.sobreNeon} />
            ) : (
              <Text style={styles.botonPrincipalTexto}>{registro ? 'Crear cuenta' : 'Entrar'}</Text>
            )}
          </Pressable>

          <Pressable onPress={cambiarModo} accessibilityRole="button" style={styles.enlace}>
            <Text style={styles.enlaceTexto}>
              {registro ? '¿Ya tienes cuenta? Inicia sesión' : '¿No tienes cuenta? Regístrate'}
            </Text>
          </Pressable>

          {__DEV__ ? (
            <View style={styles.demo}>
              <Text style={styles.demoTitulo}>Accesos rápidos (solo desarrollo)</Text>
              {CUENTAS_DEMO.map((cuenta) => (
                <Pressable
                  key={cuenta.email}
                  style={[styles.botonDemo, enviando && styles.deshabilitado]}
                  onPress={() => void ejecutar(() => login(cuenta.email, CONTRASENA_DEMO))}
                  disabled={enviando}
                  accessibilityRole="button"
                >
                  <Text style={styles.botonDemoTexto}>{cuenta.etiqueta}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colores.superficie },
  flex: { flex: 1 },
  container: { padding: 24, flexGrow: 1, justifyContent: 'center' },
  logo: { width: 160, height: 160, alignSelf: 'center', marginBottom: 8 },
  titulo: {
    fontSize: tamanos.numero,
    fontFamily: fuentes.display,
    color: colores.primario,
    textAlign: 'center',
    textShadowColor: colores.acento,
    textShadowOffset: { width: 3, height: 3 },
    textShadowRadius: 0,
  },
  subtitulo: { fontSize: 17, color: colores.textoSuave, textAlign: 'center', marginTop: 4, marginBottom: 24 },
  aviso: { backgroundColor: colores.superficieAlta, color: colores.aviso, padding: 12, borderRadius: 2, marginBottom: 16, fontSize: 14 },
  label: { fontSize: 13, marginBottom: 6, fontWeight: '600', color: colores.textoSuave },
  input: { borderWidth: 1, borderColor: colores.bordeControl, borderRadius: 2, padding: 12, marginBottom: 16, fontSize: 15, backgroundColor: colores.superficieAlta, color: colores.texto },
  error: { color: colores.peligro, fontSize: 14, marginBottom: 12 },
  botonPrincipal: { backgroundColor: colores.primario, paddingVertical: 14, borderRadius: 2, alignItems: 'center', marginTop: 4 },
  botonPrincipalTexto: { color: colores.sobreNeon, fontSize: 15, fontWeight: '700' },
  deshabilitado: { opacity: 0.6 },
  enlace: { paddingVertical: 14, alignItems: 'center' },
  enlaceTexto: { color: colores.primario, fontSize: 14, fontWeight: '600' },
  demo: { marginTop: 24, borderTopWidth: 1, borderTopColor: colores.borde, paddingTop: 16, gap: 10 },
  demoTitulo: { fontSize: 13, color: colores.textoSuave, textAlign: 'center' },
  botonDemo: { borderWidth: 1, borderColor: colores.primario, paddingVertical: 12, borderRadius: 2, alignItems: 'center' },
  botonDemoTexto: { color: colores.primario, fontSize: 15, fontWeight: '600' },
});
