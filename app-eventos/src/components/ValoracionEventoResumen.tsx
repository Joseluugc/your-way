import { StyleSheet, Text, View } from 'react-native';
import { fechaComentario } from '../domain/gamification/resumenValoracionEvento';
import { formatearMedia, textoActualizacion, textoValoraciones } from '../domain/gamification/rankingView';
import type { ValoracionesDelEventoData } from '../hooks/useValoracionesDelEvento';

import { colores } from '../theme';
/**
 * Cuerpo de «Valoración del evento» en el Resumen (Spec 14b, US-14b.6), solo para el `ADMIN`
 * organizador: media con un decimal, número de valoraciones y comentarios del más reciente al más
 * antiguo. Las estrellas siempre van en texto («4 de 5 estrellas»).
 */
export default function ValoracionEventoResumen({ datos }: { datos: ValoracionesDelEventoData }) {
  const { resumen, actualizadoAt } = datos;

  return (
    <View style={styles.superficie}>
      {resumen.total === 0 ? (
        <Text style={styles.vacio}>Aún no hay valoraciones</Text>
      ) : (
        <>
          <View
            style={styles.cifras}
            accessible
            accessibilityLabel={`Media ${formatearMedia(resumen.media)} de 5, ${textoValoraciones(resumen.total)}`}
          >
            <Text style={styles.media}>{formatearMedia(resumen.media)}</Text>
            <Text style={styles.deCinco}>de 5</Text>
            <Text style={styles.total}>{textoValoraciones(resumen.total)}</Text>
          </View>
          {resumen.comentarios.length === 0 ? (
            <Text style={styles.vacio}>Sin comentarios todavía</Text>
          ) : (
            resumen.comentarios.map((comentario) => {
              const estrellas = `${comentario.estrellas} de 5 estrellas`;
              const fecha = fechaComentario(comentario.creadoAt);
              return (
                <View
                  key={comentario.id}
                  style={styles.comentario}
                  accessible
                  accessibilityLabel={`${estrellas}. ${comentario.comentario}. ${fecha}`}
                >
                  <Text style={styles.estrellas}>{estrellas}</Text>
                  <Text style={styles.texto}>{comentario.comentario}</Text>
                  <Text style={styles.fecha}>{fecha}</Text>
                </View>
              );
            })
          )}
        </>
      )}
      <Text style={styles.actualizado}>{textoActualizacion(actualizadoAt)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  superficie: {
    backgroundColor: colores.superficie,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colores.borde,
    padding: 14,
    gap: 10,
  },
  cifras: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  media: { fontSize: 28, fontWeight: '800', color: colores.aviso },
  deCinco: { fontSize: 15, color: colores.textoSuave },
  total: { fontSize: 15, color: colores.textoSuave, marginLeft: 'auto' },
  comentario: { borderTopWidth: 1, borderTopColor: colores.borde, paddingTop: 10, gap: 4 },
  estrellas: { fontSize: 14, fontWeight: '700', color: colores.texto },
  texto: { fontSize: 15, color: colores.texto },
  fecha: { fontSize: 13, color: colores.textoSuave },
  vacio: { fontSize: 15, color: colores.textoSuave },
  actualizado: { fontSize: 13, color: colores.textoSuave },
});
