import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import ListaMiembros from '../components/ListaMiembros';
import { eventoActivoDe } from '../domain/eventos/eventoActivo';
import { useEventos } from '../hooks/useEventos';
import { useAuth } from '../providers/AuthProvider';
import { useSync } from '../providers/SyncProvider';

import { colores, fuentes } from '../theme';
/**
 * «Miembros» del ADMIN organizador: los miembros de su evento activo con un buscador y el rol de
 * cada uno (Spec 09b, US-09b.4). La lista requiere red.
 */
export default function MiembrosScreen() {
  const { perfil } = useAuth();
  const { lastSyncedAt } = useSync();
  const { eventos, loading } = useEventos();
  const evento = perfil ? eventoActivoDe(eventos, perfil.id) : null;

  if (loading) {
    return (
      <View style={styles.centrado}>
        <ActivityIndicator color={colores.primario} />
      </View>
    );
  }

  if (!evento) {
    return (
      <View style={styles.centrado}>
        <Text style={styles.titulo} accessibilityRole="header">
          Miembros
        </Text>
        <Text style={styles.texto}>Crea un evento desde el Resumen para ver a sus miembros.</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.pantalla} contentContainerStyle={styles.contenido} keyboardShouldPersistTaps="handled">
      <Text style={styles.titulo} accessibilityRole="header">
        {`Miembros de ${evento.titulo}`}
      </Text>
      <ListaMiembros
        eventoId={evento.id}
        aforoGlobal={evento.aforo_global}
        refreshToken={lastSyncedAt?.toISOString() ?? null}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pantalla: { flex: 1, backgroundColor: colores.superficieAlta },
  contenido: { padding: 16, gap: 16 },
  centrado: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12, backgroundColor: colores.superficieAlta },
  titulo: { fontSize: 20, fontFamily: fuentes.pixel, color: colores.texto },
  texto: { fontSize: 15, color: colores.textoSuave, textAlign: 'center' },
});
