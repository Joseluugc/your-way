import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { StandRankingEntry } from '../domain/gamification/ports';
import {
  etiquetaAccesibleRanking,
  formatearMedia,
  textoActualizacion,
  textoValoraciones,
  topRanking,
} from '../domain/gamification/rankingView';
import type { RankingStandsData } from '../hooks/useStandRanking';

import { colores, fuentes } from '../theme';
/** Una fila del ranking: posición, nombre, media («—» sin valoraciones) y valoraciones. */
function FilaRanking({ entrada }: { entrada: StandRankingEntry }) {
  return (
    <View accessible accessibilityLabel={etiquetaAccesibleRanking(entrada)} style={styles.fila}>
      <Text style={styles.posicion}>{entrada.position}.</Text>
      <Text style={styles.nombre} numberOfLines={1}>
        {entrada.standName}
      </Text>
      <View style={styles.datos}>
        <Text style={styles.media}>
          {entrada.averageStars === null ? '—' : `★ ${formatearMedia(entrada.averageStars)}`}
        </Text>
        <Text style={styles.valoraciones}>{textoValoraciones(entrada.ratingCount)}</Text>
      </View>
    </View>
  );
}

/**
 * Bloque «Stands mejor valorados» del pasaporte (Spec 14b, US-14b.4): los 3 primeros, «Ver todos»
 * con la lista completa en un modal y la hora de la última actualización. Sin stands no se pinta.
 */
export default function RankingStands({ entradas, actualizadoAt }: RankingStandsData) {
  const [verTodos, setVerTodos] = useState(false);
  if (entradas.length === 0) return null;
  const pie = textoActualizacion(actualizadoAt);

  return (
    <View style={styles.bloque} testID="ranking-stands">
      <Text style={styles.titulo} accessibilityRole="header">
        Stands mejor valorados
      </Text>
      {topRanking(entradas).map((entrada) => (
        <FilaRanking key={entrada.standId} entrada={entrada} />
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Ver todos"
        onPress={() => setVerTodos(true)}
        style={styles.boton}
      >
        <Text style={styles.textoBoton}>Ver todos</Text>
      </Pressable>
      <Text style={styles.pie}>{pie}</Text>

      <Modal visible={verTodos} transparent animationType="fade" onRequestClose={() => setVerTodos(false)}>
        <View style={styles.fondo}>
          <View style={styles.ventana} accessibilityViewIsModal>
            <Text style={styles.titulo} accessibilityRole="header">
              Ranking de stands
            </Text>
            <ScrollView style={styles.lista}>
              {entradas.map((entrada) => (
                <FilaRanking key={entrada.standId} entrada={entrada} />
              ))}
            </ScrollView>
            <Text style={styles.pie}>{pie}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cerrar"
              onPress={() => setVerTodos(false)}
              style={styles.boton}
            >
              <Text style={styles.textoBoton}>Cerrar</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  bloque: {
    marginHorizontal: 6,
    marginVertical: 8,
    padding: 12,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colores.borde,
    backgroundColor: colores.superficieAlta,
    gap: 6,
  },
  titulo: { fontSize: 16, fontFamily: fuentes.pixel, color: colores.texto },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36 },
  posicion: { fontSize: 15, fontWeight: '700', color: colores.primario, width: 24 },
  nombre: { flex: 1, fontSize: 15, color: colores.texto },
  datos: { alignItems: 'flex-end' },
  media: { fontSize: 15, fontWeight: '700', color: colores.texto },
  valoraciones: { fontSize: 13, color: colores.textoSuave },
  boton: {
    minHeight: 44,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colores.primario,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textoBoton: { fontSize: 15, fontFamily: fuentes.pixel, color: colores.primario },
  pie: { fontSize: 13, color: colores.textoSuave, textAlign: 'center' },
  fondo: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.5)', justifyContent: 'center', padding: 24 },
  ventana: { backgroundColor: colores.superficie, borderRadius: 2, padding: 20, gap: 12, maxHeight: '80%' },
  lista: { flexGrow: 0 },
});
