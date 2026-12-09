import { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { nombreCompleto, type MiPerfil } from '../domain/auth/perfilUsuario';
import { MENSAJE_SIN_RED_PERFIL, useMiPerfil } from '../hooks/useMiPerfil';
import { useAuth } from '../providers/AuthProvider';

import { colores, fuentes } from '../theme';
const COLORS = {
  primary: colores.primario,
  text: colores.texto,
  muted: colores.textoSuave,
  background: colores.superficieAlta,
  surface: colores.superficie,
  border: colores.borde,
  danger: colores.peligro,
  success: colores.exito,
};

/**
 * «Perfil»: quién eres en la app y, en el desplegable «Mis datos», tu nombre, apellidos y teléfono
 * para cambiarlos (con red). El correo es el de la cuenta y no se cambia aquí. «Compartir mi
 * contacto» decide si quien te escanea ve tu correo, teléfono, empresa y LinkedIn.
 */
export default function PerfilScreen() {
  const { perfil: sesion } = useAuth();
  const { conectado, perfil, error, cargando, guardando, recargar, guardar } = useMiPerfil();
  const [abierto, setAbierto] = useState(false);

  const nombre = perfil ? nombreCompleto(perfil.nombre, perfil.apellidos) : sesion?.nombre;
  const correo = perfil?.email ?? sesion?.email;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.tarjeta}>
          <Text style={styles.nombre} accessibilityRole="header">
            {nombre}
          </Text>
          {correo ? <Text style={styles.texto}>{correo}</Text> : null}
          {sesion?.evento ? <Text style={styles.texto}>{`Evento: ${sesion.evento.titulo}`}</Text> : null}
        </View>

        <View style={styles.tarjeta}>
          <Pressable
            onPress={() => setAbierto((actual) => !actual)}
            accessibilityRole="button"
            accessibilityLabel="Mis datos"
            accessibilityHint={abierto ? 'Oculta tus datos' : 'Muestra tus datos para cambiarlos'}
            accessibilityState={{ expanded: abierto }}
            style={styles.desplegable}
          >
            <Text style={styles.desplegableTitulo}>Mis datos</Text>
            <Text style={styles.desplegableIcono} accessibilityElementsHidden importantForAccessibility="no">
              {abierto ? '▲' : '▼'}
            </Text>
          </Pressable>

          {abierto ? (
            !conectado ? (
              <Text style={styles.aviso}>{MENSAJE_SIN_RED_PERFIL}</Text>
            ) : error ? (
              <View style={styles.filaError}>
                <Text style={styles.error} accessibilityRole="alert">
                  {error}
                </Text>
                <Pressable onPress={recargar} accessibilityRole="button" style={styles.reintentar}>
                  <Text style={styles.enlace}>Reintentar</Text>
                </Pressable>
              </View>
            ) : cargando || !perfil ? (
              <ActivityIndicator color={COLORS.primary} />
            ) : (
              // Se monta con los datos leídos; al guardar ya muestra los valores nuevos.
              <FormularioPerfil
                perfil={perfil}
                guardando={guardando}
                onGuardar={guardar}
              />
            )
          ) : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function FormularioPerfil({
  perfil,
  guardando,
  onGuardar,
}: {
  perfil: MiPerfil;
  guardando: boolean;
  onGuardar: (
    datos: { nombre: string; apellidos: string; telefono: string },
    compartirContacto: boolean,
  ) => Promise<string | null>;
}) {
  const [nombre, setNombre] = useState(perfil.nombre);
  const [apellidos, setApellidos] = useState(perfil.apellidos ?? '');
  const [telefono, setTelefono] = useState(perfil.telefono ?? '');
  const [compartir, setCompartir] = useState(perfil.compartirContacto);
  const [mensaje, setMensaje] = useState<{ error: boolean; texto: string } | null>(null);

  async function enviar() {
    setMensaje(null);
    const error = await onGuardar({ nombre, apellidos, telefono }, compartir);
    setMensaje(error ? { error: true, texto: error } : { error: false, texto: 'Datos guardados' });
  }

  return (
    <View style={styles.formulario}>
      <Text style={styles.label}>Nombre</Text>
      <TextInput
        style={styles.input}
        value={nombre}
        onChangeText={setNombre}
        autoComplete="name-given"
        textContentType="givenName"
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
      <Text style={styles.label}>Correo</Text>
      <Text style={styles.soloLectura} accessibilityLabel={`Correo: ${perfil.email}. No se puede cambiar.`}>
        {perfil.email}
      </Text>

      <View style={styles.filaInterruptor}>
        <View style={styles.flex}>
          <Text style={styles.interruptorTitulo}>Compartir mi contacto</Text>
          <Text style={styles.texto}>Quien lea tu pulsera verá tu correo y tu teléfono.</Text>
        </View>
        <Switch
          value={compartir}
          onValueChange={setCompartir}
          accessibilityLabel="Compartir mi contacto"
          trackColor={{ true: COLORS.primary, false: colores.bordeControl }}
        />
      </View>

      {mensaje ? (
        <Text style={mensaje.error ? styles.error : styles.exito} accessibilityRole="alert">
          {mensaje.texto}
        </Text>
      ) : null}

      <Pressable
        onPress={() => void enviar()}
        disabled={guardando}
        accessibilityRole="button"
        accessibilityLabel="Guardar mis datos"
        accessibilityState={{ disabled: guardando, busy: guardando }}
        style={[styles.boton, guardando && styles.deshabilitado]}
      >
        {guardando ? <ActivityIndicator color={colores.sobreNeon} /> : <Text style={styles.botonTexto}>Guardar</Text>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: COLORS.background },
  container: { padding: 16, gap: 16 },
  tarjeta: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 2,
    padding: 16,
    gap: 6,
  },
  nombre: { fontSize: 22, fontWeight: '700', color: COLORS.text },
  texto: { fontSize: 15, color: COLORS.muted },
  desplegable: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  desplegableTitulo: { fontSize: 17, fontFamily: fuentes.pixel, color: COLORS.text },
  desplegableIcono: { fontSize: 14, color: COLORS.primary },
  formulario: { marginTop: 8 },
  label: { fontSize: 13, marginBottom: 6, fontWeight: '600', color: colores.textoSuave },
  input: {
    borderWidth: 1,
    borderColor: colores.bordeControl,
    borderRadius: 2,
    padding: 12,
    marginBottom: 16,
    fontSize: 15,
    backgroundColor: colores.superficieAlta,
    color: COLORS.text,
  },
  soloLectura: { fontSize: 15, color: COLORS.text, marginBottom: 16 },
  filaInterruptor: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  interruptorTitulo: { fontSize: 15, fontWeight: '600', color: COLORS.text },
  aviso: { color: colores.aviso, backgroundColor: colores.superficieAlta, padding: 12, borderRadius: 2, fontSize: 14, marginTop: 8 },
  filaError: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  error: { color: COLORS.danger, fontSize: 14, marginBottom: 12 },
  exito: { color: COLORS.success, fontSize: 14, marginBottom: 12 },
  botonTexto: { color: colores.sobreNeon, fontSize: 15, fontFamily: fuentes.pixel },
  reintentar: { paddingVertical: 8, paddingHorizontal: 4 },
  enlace: { color: COLORS.primary, fontWeight: '600', fontSize: 14 },
  boton: { backgroundColor: COLORS.primary, paddingVertical: 14, borderRadius: 2, alignItems: 'center' },
  deshabilitado: { opacity: 0.6 },
});
