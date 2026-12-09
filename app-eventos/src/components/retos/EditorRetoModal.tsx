import { Modal, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';
import { RetoRepository } from '../../database/RetoRepository';
import type { Stand } from '../../domain/map/mapTypes';
import { assertPuedeEditarReto, type RetoStand, type TipoReto } from '../../domain/retos/reto';
import { useAuth } from '../../providers/AuthProvider';
import EditorReto from './EditorReto';

import { colores } from '../../theme';
/** Estand nuevo, aún sin guardar (Spec 17): el reto no se escribe en SQLite, se devuelve. */
export interface BorradorRetoEstand {
  /** Id que tendrá el estand al guardarse. */
  standId: string;
  /** Reto guardado (o `null` si se quitó) en el borrador del estand. */
  onCambiar(reto: RetoStand | null): void;
}

interface EditorRetoModalProps {
  /** Stand cuyo reto se edita; con `null` (y sin `borrador`) se cierra el modal. */
  stand: Stand | null;
  /** Tipo del reto que se edita (Spec 17): quiz o juego. */
  tipo: TipoReto;
  /** Reto actual de ese tipo, o `null` para crearlo. */
  reto: RetoStand | null;
  onCerrar(): void;
  /** Tras guardar o quitar el reto en SQLite (`PENDING`): releer y sincronizar. */
  onCambiado?(): void;
  /** Estand nuevo: el reto se guarda con el estand, no aquí. Sustituye a `stand`. */
  borrador?: BorradorRetoEstand | null;
}

/**
 * Editor del reto en un modal (Spec 13, TASK-48; Spec 17). Lo usan «Mi stand» (EXHIBITOR) y la
 * ficha del stand del mapa (STAFF y ADMIN organizador). Escribe primero en SQLite; la subida la
 * hace la sincronización del mapa. Con `borrador` no escribe nada: lo guarda `saveStand` al crear
 * el estand. Comprobar el permiso aquí es UX: la autorización real es la RLS.
 */
export default function EditorRetoModal({ stand, tipo, reto, onCerrar, onCambiado, borrador }: EditorRetoModalProps) {
  const database = useSQLiteContext();
  const { perfil } = useAuth();
  const standId = borrador?.standId ?? stand?.id ?? null;

  const guardar = async (nuevo: RetoStand) => {
    if (borrador) {
      borrador.onCambiar(nuevo);
      onCerrar();
      return;
    }
    if (!stand) return;
    assertPuedeEditarReto(perfil, stand);
    await new RetoRepository(database).guardarReto(nuevo, stand.evento_id, perfil?.id ?? null);
    onCambiado?.();
    onCerrar();
  };

  const quitar = async () => {
    if (borrador) {
      borrador.onCambiar(null);
      onCerrar();
      return;
    }
    if (!stand || !reto) return;
    assertPuedeEditarReto(perfil, stand);
    await new RetoRepository(database).quitarReto(reto.id);
    onCambiado?.();
    onCerrar();
  };

  return (
    <Modal visible={standId !== null} animationType="slide" onRequestClose={onCerrar}>
      <SafeAreaView style={styles.pantalla}>
        <ScrollView contentContainerStyle={styles.contenido} keyboardShouldPersistTaps="handled">
          {standId ? (
            <EditorReto
              // Un stand, tipo o reto distinto empieza con un borrador nuevo.
              key={`${standId}#${tipo}#${reto?.id ?? 'nuevo'}`}
              standId={standId}
              tipo={tipo}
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
  pantalla: { flex: 1, backgroundColor: colores.superficieAlta },
  contenido: { padding: 16 },
});
