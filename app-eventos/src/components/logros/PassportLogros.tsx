import { useEffect, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import type { LogrosPasaporte } from '../../domain/gamification/logrosConseguidos';
import type { EventAchievement } from '../../domain/gamification/logrosEvento';
import { bordePixel, colores, fuentes } from '../../theme';
import EntradaAnimada from '../ui/EntradaAnimada';
import { usePop } from '../ui/usePop';

/** Un logro conseguido hace menos de esto se celebra con un «pop» al verlo (Spec 18). */
const RECIENTE_MS = 60_000;

interface Props {
  logros: LogrosPasaporte;
}

/**
 * Logros del evento en el pasaporte (Spec 12, US-12.5; Spec 17, US-17.6): una cuadrícula arriba
 * del pasaporte con todos los logros desde el principio. Los conseguidos van en color con ✓; los
 * bloqueados, en gris con 🔒 y la pista para conseguirlos. El estado se dice con texto e icono, no
 * solo con color. Las casillas entran escalonadas y un logro recién conseguido hace un «pop»
 * (Spec 18).
 */
export default function PassportLogros({ logros }: Props) {
  const { conseguidos, pendientes } = logros;
  const total = conseguidos.length + pendientes.length;
  // Hora de la primera vista, para decidir qué logros son recientes.
  const [vistoA] = useState(() => Date.now());

  return (
    <View style={styles.contenedor}>
      <Text style={styles.titulo} accessibilityRole="header">
        {total === 0 ? 'Logros' : `Logros ${conseguidos.length} de ${total}`}
      </Text>
      {total === 0 ? (
        <Text style={styles.vacio}>Este evento aún no tiene logros</Text>
      ) : (
        <View style={styles.cuadricula}>
          {conseguidos.map((logro, indice) => (
            <CasillaLogro
              key={logro.id}
              logro={logro}
              conseguido
              indice={indice}
              reciente={vistoA - Date.parse(logro.unlocked_at) < RECIENTE_MS}
            />
          ))}
          {pendientes.map((logro, indice) => (
            <CasillaLogro key={logro.id} logro={logro} conseguido={false} indice={conseguidos.length + indice} />
          ))}
        </View>
      )}
    </View>
  );
}

interface CasillaLogroProps {
  logro: EventAchievement;
  conseguido: boolean;
  indice: number;
  reciente?: boolean;
}

function CasillaLogro({ logro, conseguido, indice, reciente = false }: CasillaLogroProps) {
  const { pop, estilo } = usePop();
  useEffect(() => {
    if (reciente) pop();
  }, [reciente, pop]);
  const estado = conseguido ? 'Conseguido' : 'Bloqueado';
  const pista = logro.stand_id ? 'Sella su stand' : 'Entra en la sala';
  const descripcion = logro.descripcion ? ` ${logro.descripcion}.` : '';
  return (
    <EntradaAnimada indice={indice} style={styles.celda}>
    <Animated.View style={estilo}>
    <View
      testID={conseguido ? 'logro-conseguido' : 'logro-bloqueado'}
      style={[styles.casilla, conseguido ? styles.casillaConseguida : styles.casillaBloqueada]}
      accessible
      accessibilityLabel={`${logro.nombre}, ${estado.toLowerCase()}.${descripcion}${conseguido ? '' : ` ${pista}.`}`}
    >
      <Text style={styles.icono}>{conseguido ? '✓' : '🔒'}</Text>
      <Text style={[styles.nombre, !conseguido && styles.nombreBloqueado]} numberOfLines={2}>
        {logro.nombre}
      </Text>
      <Text style={[styles.estado, conseguido && styles.estadoConseguido]}>{conseguido ? estado : pista}</Text>
    </View>
    </Animated.View>
    </EntradaAnimada>
  );
}

const styles = StyleSheet.create({
  contenedor: { marginTop: 12, marginBottom: 4, marginHorizontal: 6, gap: 8 },
  titulo: { fontSize: 18, fontFamily: fuentes.pixel, color: colores.texto },
  vacio: { fontSize: 15, color: colores.textoSuave },
  cuadricula: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  celda: { width: '31%', minWidth: 96, flexGrow: 1 },
  casilla: {
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  casillaConseguida: { backgroundColor: colores.superficieAlta, ...bordePixel(colores.acento) },
  casillaBloqueada: { backgroundColor: colores.superficie, ...bordePixel(colores.borde) },
  icono: { fontSize: 24, color: colores.acento },
  nombre: { fontSize: 14, fontWeight: '600', color: colores.texto, textAlign: 'center' },
  nombreBloqueado: { color: colores.textoSuave },
  estado: { fontSize: 12, color: colores.textoSuave, textAlign: 'center' },
  estadoConseguido: { color: colores.acento, fontFamily: fuentes.pixel },
});
