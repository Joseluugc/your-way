import { Bungee_400Regular } from '@expo-google-fonts/bungee/400Regular';
import { Silkscreen_400Regular } from '@expo-google-fonts/silkscreen/400Regular';
import { Silkscreen_700Bold } from '@expo-google-fonts/silkscreen/700Bold';
import { DarkTheme, ThemeProvider, type Theme } from '@react-navigation/native';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { initializeAppDatabase } from '../database/initializeDatabase';
import { pestanasPorPerfil, puedeVincularPulsera } from '../domain/auth/roles';
import DialogoArcadeHost from '../components/ui/DialogoArcade';
import { AuthProvider, useAuth } from '../providers/AuthProvider';
import { AvisosRecompensaProvider } from '../providers/AvisosRecompensaProvider';
import { GamificationProvider } from '../providers/GamificationProvider';
import { NfcReaderProvider } from '../providers/NfcReaderProvider';
import { NotificationProvider } from '../providers/NotificationProvider';
import { SyncProvider } from '../providers/SyncProvider';
import { colores, fuentes } from '../theme';
import { View } from 'react-native';

/** Tema de navegación arcade (Spec 18): fondos, cabeceras y barra de pestañas oscuros. */
const TEMA_NAVEGACION: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colores.primario,
    background: colores.fondo,
    card: colores.superficie,
    text: colores.texto,
    border: colores.borde,
    notification: colores.acento,
  },
  fonts: {
    ...DarkTheme.fonts,
    bold: { fontFamily: fuentes.pixel, fontWeight: '400' },
    heavy: { fontFamily: fuentes.pixelNegrita, fontWeight: '400' },
  },
};

export default function RootLayout() {
  // Fuentes arcade (Spec 18). Mientras cargan se ve solo el fondo, sin texto que cambie de fuente;
  // si fallan, la app sigue con la fuente del sistema.
  const [fuentesListas, errorFuentes] = useFonts({ Silkscreen_400Regular, Silkscreen_700Bold, Bungee_400Regular });
  if (!fuentesListas && !errorFuentes) return <View style={{ flex: 1, backgroundColor: colores.fondo }} />;

  return (
    <ThemeProvider value={TEMA_NAVEGACION}>
    <SQLiteProvider
      databaseName="your-way-v2.db"
      onInit={initializeAppDatabase}
      options={{ enableChangeListener: true }}
    >
      <AuthProvider>
        <SyncProvider>
          <GamificationProvider>
            {/* Spec 17: aviso flotante de sellos, logros e insignias, encima de toda la app. */}
            <AvisosRecompensaProvider>
              <NotificationProvider>
                <NfcReaderProvider>
                  <StatusBar style="light" />
                  <RootNavigator />
                  <DialogoArcadeHost />
                </NfcReaderProvider>
              </NotificationProvider>
            </AvisosRecompensaProvider>
          </GamificationProvider>
        </SyncProvider>
      </AuthProvider>
    </SQLiteProvider>
    </ThemeProvider>
  );
}

/**
 * Sin sesión solo existe `login` (Spec 08, US-08.1). Con sesión, las pestañas del perfil; un
 * USER sin evento no tiene pestañas y solo ve "Unirse a un evento" (Spec 09b).
 */
function RootNavigator() {
  const { estado, perfil } = useAuth();
  const pestanas = perfil ? pestanasPorPerfil(perfil) : [];
  const conPestanas = pestanas.length > 0;
  const puedeSellar = pestanas.includes('escaner');
  const gestiona = pestanas.includes('puertas');
  const vinculaPulsera = puedeVincularPulsera(perfil);

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colores.fondo } }}>
      <Stack.Protected guard={estado === 'con-sesion' && conPestanas}>
        <Stack.Screen name="(tabs)" />
      </Stack.Protected>
      {/* Reto de un estand (Spec 13): solo para quien tiene el escáner de sellos. */}
      <Stack.Protected guard={estado === 'con-sesion' && puedeSellar}>
        <Stack.Screen name="reto/[standId]" />
      </Stack.Protected>
      {/* Salida y premios (Spec 12, US-12.7): STAFF del evento y ADMIN organizador. */}
      <Stack.Protected guard={estado === 'con-sesion' && gestiona}>
        <Stack.Screen name="salida" />
      </Stack.Protected>
      {/* «Mi pulsera» (Spec 15, US-15.1): miembros del evento, no el ADMIN organizador. */}
      <Stack.Protected guard={estado === 'con-sesion' && vinculaPulsera}>
        <Stack.Screen
          name="pulsera"
          options={{ headerShown: true, title: 'Mi pulsera', headerBackTitle: 'Volver' }}
        />
      </Stack.Protected>
      <Stack.Protected guard={estado === 'con-sesion' && !conPestanas}>
        <Stack.Screen name="unirse" />
        <Stack.Screen name="unirse-qr" />
      </Stack.Protected>
      <Stack.Protected guard={estado === 'sin-sesion'}>
        <Stack.Screen name="login" />
      </Stack.Protected>
    </Stack>
  );
}
