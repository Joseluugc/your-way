import { Modal, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';
import { RetoRepository } from '../../database/RetoRepository';
import type { Stand } from '../../domain/map/mapTypes';
import { assertPuedeEditarReto, type RetoStand } from '../../domain/retos/reto';
import { useAuth } from '../../providers/AuthProvider';
import EditorReto from './EditorReto';

interface EditorRetoModalProps {
  /** Stand cuyo reto se edita; `null` cierra el modal. */
  stand: Stand | null;
  reto: RetoStand | null;
  onCerrar(): void;
  /** Tras guardar o quitar el reto en SQLite (`PENDING`): releer y sincronizar. */
  onCambiado(): void;
}

/**
 * Editor del reto en un modal (Spec 13, TASK-48). Lo usan «Mi stand» (EXHIBITOR) y la ficha del
 * stand del mapa (STAFF y ADMIN organizador). Escribe primero en SQLite; la subida la hace la
 * sincronización del mapa. Comprobar el permiso aquí es UX: la autorización real es la RLS.
 */
export default function EditorRetoModal({ stand, reto, onCerrar, onCambiado }: EditorRetoModalProps) {
  const database = useSQLiteContext();
  const { perfil } = useAuth();

  const guardar = async (nuevo: RetoStand) => {
    if (!stand) return;
    assertPuedeEditarReto(perfil, stand);
    await new RetoRepository(database).guardarReto(nuevo, stand.evento_id, perfil?.id ?? null);
    onCambiado();
    onCerrar();
  };

  const quitar = async () => {
    if (!stand || !reto) return;
    assertPuedeEditarReto(perfil, stand);
    await new RetoRepository(database).quitarReto(reto.id);
    onCambiado();
    onCerrar();
  };

  return (
    <Modal visible={stand !== null} animationType="slide" onRequestClose={onCerrar}>
      <SafeAreaView style={styles.pantalla}>
        <ScrollView contentContainerStyle={styles.contenido} keyboardShouldPersistTaps="handled">
          {stand ? (
            <EditorReto
              // Un stand o reto distinto empieza con un borrador nuevo.
              key={`${stand.id}#${reto?.id ?? 'nuevo'}`}
              standId={stand.id}
              reto={reto}
              onGuardar={guardar}
              onQuitar={quitar}
              onCancelar={onCerrar}
            />
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pantalla: { flex: 1, backgroundColor: '#F6F8F7' },
  contenido: { padding: 16 },
});
