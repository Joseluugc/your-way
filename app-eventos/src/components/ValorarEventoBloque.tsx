import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { EventoDelPerfil } from '../domain/auth/authTypes';
import { formatearEstrellas } from '../domain/gamification/passportView';
import { useValoracionEvento } from '../hooks/useValoracionEvento';
import ValorarEventoModal from './ValorarEventoModal';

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
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#DCE5E2',
    backgroundColor: '#F4F8F7',
    gap: 6,
  },
  titulo: { fontSize: 16, fontWeight: '700', color: '#173A35' },
  texto: { fontSize: 15, color: '#304A44' },
  estrellas: { fontSize: 22, color: '#8A5300' },
  boton: {
    minHeight: 44,
    borderRadius: 8,
    backgroundColor: '#13695F',
    alignItems: 'center',
    justifyContent: 'center',
  },
  textoBoton: { fontSize: 16, fontWeight: '700', color: '#FFFFFF' },
});
