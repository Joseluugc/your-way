import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { MapRepository } from '../database/MapRepository';
import { RetoRepository } from '../database/RetoRepository';
import EditorRetoModal from '../components/retos/EditorRetoModal';
import RetosDelEstand from '../components/retos/RetosDelEstand';
import { syncMapAndOccupancy } from '../domain/map/syncMapAndOccupancy';
import { ensureSession } from '../lib/supabase';
import { SupabaseMapDataSource } from '../sync/supabaseMapDataSource';
import type { Stand } from '../domain/map/mapTypes';
import { standsDelExpositor } from '../domain/retos/expositor';
import { puedeEditarReto, type RetoStand, type TipoReto } from '../domain/retos/reto';
import { useAuth } from '../providers/AuthProvider';

import { colores, fuentes } from '../theme';
interface StandConRetos {
  stand: Stand;
  /** Quiz y juego del stand (Spec 17): como mucho uno de cada. */
  retos: RetoStand[];
}

/**
 * «Mi stand» (Spec 13, US-13.1): el EXHIBITOR ve los stands del evento de los que es expositor
 * (`stands.owner_id`) y el quiz y el juego de cada uno, y los configura (TASK-48, Spec 17). Lee y escribe en SQLite:
 * funciona sin conexión. Tras guardar se intenta subir; si no hay red, lo sube la próxima
 * sincronización del mapa.
 */
export default function MiStandScreen() {
  const database = useSQLiteContext();
  const { perfil } = useAuth();
  const eventoId = perfil?.evento?.id ?? null;
  const userId = perfil?.id ?? null;
  const [stands, setStands] = useState<StandConRetos[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<{ standId: string; tipo: TipoReto } | null>(null);
  const enEdicion = editando ? (stands?.find((s) => s.stand.id === editando.standId) ?? null) : null;

  const cargar = useCallback(async () => {
    if (!eventoId || !userId) {
      setStands([]);
      return;
    }
    try {
      const [todos, retos] = await Promise.all([
        new MapRepository(database).getStands(eventoId),
        new RetoRepository(database).getRetosDeEvento(eventoId),
      ]);
      setStands(
        standsDelExpositor(todos, userId).map((stand) => ({
          stand,
          retos: retos.filter((reto) => reto.standId === stand.id),
        })),
      );
      setError(null);
    } catch (cargaError: unknown) {
      console.warn('No se pudieron cargar tus stands.', cargaError);
      setError('No se pudieron cargar tus stands.');
    }
  }, [database, eventoId, userId]);

  const subir = useCallback(() => {
    if (!eventoId || !userId) return;
    void ensureSession()
      .then((conSesion) =>
        syncMapAndOccupancy(
          new MapRepository(database),
          new SupabaseMapDataSource(),
          conSesion,
          undefined,
          eventoId,
          { userId, esOrganizador: perfil?.rol === 'ADMIN' },
        ),
      )
      .then(() => cargar())
      .catch((subida: unknown) => {
        // El reto queda PENDING en SQLite: se reintenta en la próxima sincronización.
        console.warn('No se pudo subir el reto; se reintentará.', subida);
      });
  }, [cargar, database, eventoId, perfil?.rol, userId]);

  // Al volver a la pestaña se relee: el mapa puede haber sincronizado stands o retos nuevos.
  useFocusEffect(
    useCallback(() => {
      void cargar();
    }, [cargar]),
  );

  return (
    <SafeAreaView style={styles.pantalla} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.contenido}>
        {error ? (
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
        {stands === null ? <Text style={styles.aviso}>Cargando…</Text> : null}
        {stands !== null && stands.length === 0 ? (
          <View style={styles.vacio}>
            <Text style={styles.titulo}>No tienes stands asignados</Text>
            <Text style={styles.aviso}>
              Pide al personal del evento que te asigne como expositor de tu stand.
            </Text>
          </View>
        ) : null}
        {stands?.map(({ stand, retos }) => (
          <View
            key={stand.id}
            style={styles.tarjeta}
          >
            <Text style={styles.titulo}>{stand.name}</Text>
            <RetosDelEstand
              retos={retos}
              standName={stand.name}
              puedeEditar={puedeEditarReto(perfil, stand)}
              onEditar={(tipo) => setEditando({ standId: stand.id, tipo })}
            />
          </View>
        ))}
      </ScrollView>
      <EditorRetoModal
        stand={enEdicion?.stand ?? null}
        tipo={editando?.tipo ?? 'CUESTIONARIO'}
        reto={enEdicion?.retos.find((reto) => reto.tipo === editando?.tipo) ?? null}
        onCerrar={() => setEditando(null)}
        onCambiado={() => {
          void cargar();
          subir();
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  pantalla: { flex: 1, backgroundColor: colores.superficieAlta },
  contenido: { padding: 16, gap: 12 },
  vacio: { gap: 6, paddingVertical: 24 },
  tarjeta: {
    gap: 4,
    padding: 16,
    borderRadius: 2,
    backgroundColor: colores.superficie,
    borderWidth: 1,
    borderColor: colores.borde,
  },
  boton: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
    marginTop: 8,
    paddingHorizontal: 14,
    borderRadius: 2,
    backgroundColor: colores.primario,
  },
  textoBoton: { color: colores.sobreNeon, fontSize: 15, fontFamily: fuentes.pixel },
  titulo: { color: colores.texto, fontSize: 17, fontFamily: fuentes.pixel },
  reto: { color: colores.textoSuave, fontSize: 15 },
  aviso: { color: colores.textoSuave, fontSize: 15 },
  error: { color: colores.peligro, fontSize: 15 },
});
