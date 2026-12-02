import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { initializeAppDatabase } from '../database/initializeDatabase';
import { pestanasPorPerfil } from '../domain/auth/roles';
import { AuthProvider, useAuth } from '../providers/AuthProvider';
import { GamificationProvider } from '../providers/GamificationProvider';
import { NfcReaderProvider } from '../providers/NfcReaderProvider';
import { NotificationProvider } from '../providers/NotificationProvider';
import { SyncProvider } from '../providers/SyncProvider';

export default function RootLayout() {
  return (
    <SQLiteProvider
      databaseName="your-way-v2.db"
      onInit={initializeAppDatabase}
      options={{ enableChangeListener: true }}
    >
      <AuthProvider>
        <SyncProvider>
          <GamificationProvider>
            <NotificationProvider>
              <NfcReaderProvider>
                <StatusBar style="auto" />
                <RootNavigator />
              </NfcReaderProvider>
            </NotificationProvider>
          </GamificationProvider>
        </SyncProvider>
      </AuthProvider>
    </SQLiteProvider>
  );
}

/**
 * Sin sesión solo existe `login` (Spec 08, US-08.1). Con sesión, las pestañas del perfil; un
 * USER sin evento no tiene pestañas y solo ve "Unirse a un evento" (Spec 09b).
 */
function RootNavigator() {
  const { estado, perfil } = useAuth();
  const conPestanas = perfil !== null && pestanasPorPerfil(perfil).length > 0;

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={estado === 'con-sesion' && conPestanas}>
        <Stack.Screen name="(tabs)" />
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
