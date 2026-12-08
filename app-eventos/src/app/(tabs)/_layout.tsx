import { Pressable, StyleSheet, Text, View, type ColorValue } from 'react-native';
import { Tabs } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import BotonAbandonarEvento from '../../components/BotonAbandonarEvento';
import { pestanasPorPerfil } from '../../domain/auth/roles';
import { useAuth } from '../../providers/AuthProvider';
import { colores, fuentes, lineaNeon } from '../../theme';

/**
 * Pestañas según el perfil (Spec 08, US-08.4; Spec 09b). `Tabs.Protected` impide además abrir por
 * URL una ruta de otro perfil: se redirige a la pestaña inicial (Resumen o Pasaporte). Es solo
 * UX; la autorización real es RLS.
 * ADMIN y STAFF del evento: Resumen, Mapa y Puertas. ATTENDEE, VIP y EXHIBITOR: Pasaporte, Escáner y
 * Mapa; el EXHIBITOR además Mi stand (Spec 13). Todos los miembros (no el ADMIN): Contactos (Spec 15).
 * El ADMIN, además, Miembros. Todos: Perfil.
 * El orden de declaración es el orden de la barra (ver `pestanasPorPerfil`).
 */
export default function TabsLayout() {
  const { perfil } = useAuth();
  const pestanas = perfil ? pestanasPorPerfil(perfil) : [];
  const gestion = pestanas.includes('index');

  return (
    <Tabs
      screenOptions={{
        headerShown: true,
        headerRight: () => (
          <View style={styles.cabecera}>
            <BotonAbandonarEvento />
            <BotonCerrarSesion />
          </View>
        ),
        // Spec 18: barra arcade con línea neón y etiquetas en fuente pixel.
        tabBarActiveTintColor: colores.primario,
        tabBarInactiveTintColor: colores.textoSuave,
        tabBarStyle: { backgroundColor: colores.superficie, ...lineaNeon(colores.primario) },
        tabBarLabelStyle: { fontFamily: fuentes.pixel, fontSize: 10 },
        headerStyle: { backgroundColor: colores.superficie },
        headerTitleStyle: { fontFamily: fuentes.pixel, color: colores.texto },
        headerTintColor: colores.primario,
        sceneStyle: { backgroundColor: colores.fondo },
      }}
    >
      {/* Sin redirectTo, Expo Router llevaría a otra pestaña cualquiera (p. ej. NFC). */}
      <Tabs.Protected guard={gestion} redirectTo="/pasaporte">
        <Tabs.Screen
          name="index"
          options={{ title: 'Resumen', tabBarLabel: 'Resumen', tabBarIcon: icono({ ios: 'square.grid.2x2', android: 'dashboard', web: 'dashboard' }) }}
        />
      </Tabs.Protected>
      <Tabs.Protected guard={pestanas.includes('pasaporte')} redirectTo="/">
        <Tabs.Screen
          name="pasaporte"
          options={{ title: 'Pasaporte', tabBarLabel: 'Pasaporte', tabBarIcon: icono({ ios: 'person.text.rectangle', android: 'badge', web: 'badge' }) }}
        />
        <Tabs.Screen
          name="escaner"
          options={{ title: 'Escáner', tabBarLabel: 'Escáner', tabBarIcon: icono({ ios: 'wave.3.right', android: 'contactless', web: 'contactless' }) }}
        />
      </Tabs.Protected>
      <Tabs.Screen
          name="mapa"
          options={{ title: 'Mapa', tabBarLabel: 'Mapa', tabBarIcon: icono({ ios: 'map', android: 'map', web: 'map' }) }}
        />
      {/* Spec 13: el EXHIBITOR configura el reto de sus stands. */}
      <Tabs.Protected guard={pestanas.includes('mi-stand')} redirectTo="/pasaporte">
        <Tabs.Screen
          name="mi-stand"
          options={{ title: 'Mi stand', tabBarLabel: 'Mi stand', tabBarIcon: icono({ ios: 'storefront', android: 'storefront', web: 'storefront' }) }}
        />
      </Tabs.Protected>
      <Tabs.Protected guard={pestanas.includes('puertas')} redirectTo="/pasaporte">
        <Tabs.Screen
          name="puertas"
          options={{ title: 'Puertas', tabBarLabel: 'Puertas', tabBarIcon: icono({ ios: 'door.left.hand.open', android: 'door_front', web: 'door_front' }) }}
        />
      </Tabs.Protected>
      {/* El ADMIN organizador gestiona los miembros de su evento y su rol. */}
      <Tabs.Protected guard={pestanas.includes('miembros')} redirectTo="/">
        <Tabs.Screen
          name="miembros"
          options={{ title: 'Miembros', tabBarLabel: 'Miembros', tabBarIcon: icono({ ios: 'person.3', android: 'groups', web: 'groups' }) }}
        />
      </Tabs.Protected>
      {/* Spec 15 (US-15.4): cualquier miembro del evento guarda contactos leyendo pulseras. */}
      <Tabs.Protected guard={pestanas.includes('contactos')} redirectTo="/">
        <Tabs.Screen
          name="contactos"
          options={{ title: 'Contactos', tabBarLabel: 'Contactos', tabBarIcon: icono({ ios: 'person.2.wave.2', android: 'group', web: 'group' }) }}
        />
      </Tabs.Protected>
      {/* Datos personales: cualquier perfil con pestañas. */}
      <Tabs.Protected guard={pestanas.includes('perfil')} redirectTo="/">
        <Tabs.Screen
          name="perfil"
          options={{ title: 'Perfil', tabBarLabel: 'Perfil', tabBarIcon: icono({ ios: 'person.crop.circle', android: 'account_circle', web: 'account_circle' }) }}
        />
      </Tabs.Protected>
      {/* Prueba de concepto NFC (Spec 02): solo visible en desarrollo. */}
      <Tabs.Screen
        name="nfc"
        options={{
          title: 'NFC',
          tabBarLabel: 'NFC',
          tabBarIcon: icono({ ios: 'sensor.tag.radiowaves.forward', android: 'nfc', web: 'nfc' }),
          href: __DEV__ ? undefined : null,
        }}
      />
      {/* Prueba de los minijuegos del reto (Spec 13b): solo visible en desarrollo. */}
      <Tabs.Screen
        name="minijuegos"
        options={{
          title: 'Minijuegos',
          tabBarLabel: 'Juegos',
          tabBarIcon: icono({ ios: 'gamecontroller', android: 'sports_esports', web: 'sports_esports' }),
          href: __DEV__ ? undefined : null,
        }}
      />
    </Tabs>
  );
}

/**
 * Icono de pestaña con `expo-symbols`: SF Symbols en iOS y Material Symbols en Android y web.
 * Sin `tabBarIcon`, React Navigation pinta un marcador «⏷».
 */
function icono(name: SymbolViewProps['name']) {
  function TabBarIcon({ color, size }: { color: ColorValue; size: number }) {
    return <SymbolView name={name} tintColor={color} size={size} />;
  }
  return TabBarIcon;
}

function BotonCerrarSesion() {
  const { logout } = useAuth();
  return (
    <Pressable
      onPress={() => void logout()}
      accessibilityRole="button"
      accessibilityLabel="Cerrar sesión"
      hitSlop={8}
      style={styles.boton}
    >
      <Text style={styles.texto}>Cerrar sesión</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cabecera: { flexDirection: 'row', alignItems: 'center' },
  boton: { paddingHorizontal: 16, paddingVertical: 8 },
  texto: { color: colores.primario, fontSize: 13, fontFamily: fuentes.pixel },
});
