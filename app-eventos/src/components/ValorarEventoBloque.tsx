import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { EventoDelPerfil } from '../domain/auth/authTypes';
import { formatearEstrellas } from '../domain/gamification/passportView';
import { useValoracionEvento } from '../hooks/useValoracionEvento';
import ValorarEventoModal from './ValorarEventoModal';

import { colores, fuentes } from '../theme';
/**
 * Bloque «Valora el evento» del pasaporte (Spec 14b, US-14b.5). Sin valorar ofrece hacerlo; ya
 * valorado muestra las estrellas y el comentario enviados y no deja repetir. No se pinta para el
 * `STAFF` ni con el evento sin abrir o finalizado.
 */
export default function ValorarEventoBloque() {
  const estado = useValoracionEvento();
  const [abierto, setAbierto] = useState<EventoDelPerfil | null>(null);

  if (estado.tipo === 'oculto') return null;

  if (estado.tipo === 'valorado') {
    const { stars, comment } = estado.valoracion;
    return (
      <View style={styles.bloque} testID="valorar-evento">
        <Text style={styles.titulo}>Tu valoración del evento</Text>
        <Text style={styles.estrellas} accessibilityLabel={`${stars} de 5 estrellas`}>
          {formatearEstrellas(stars)}
        </Text>
        {comment ? <Text style={styles.texto}>{comment}</Text> : null}
      </View>
    );
  }

  return (
    <View style={styles.bloque} testID="valorar-evento">
      <Text style={styles.titulo}>Valora el evento</Text>
      <Text style={styles.texto}>Tu opinión ayuda a la organización a mejorar.</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Valorar el evento"
        onPress={() => setAbierto(estado.evento)}
        style={styles.boton}
      >
        <Text style={styles.textoBoton}>Valorar el evento</Text>
      </Pressable>
      <ValorarEventoModal evento={abierto} onCerrar={() => setAbierto(null)} />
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
  texto: { fontSize: 15, color: colores.textoSuave },
  estrellas: { fontSize: 22, color: colores.aviso },
  boton: {
    minHeight: 44,
    borderRadius: 2,
    backgroundColor: colores.primario,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textoBoton: { fontSize: 15, fontFamily: fuentes.pixel, color: colores.sobreNeon },
});
