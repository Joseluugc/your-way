import { StyleSheet, Text, View } from 'react-native';
import type { LogrosPasaporte } from '../../domain/gamification/logrosConseguidos';
import type { EventAchievement } from '../../domain/gamification/logrosEvento';

interface Props {
  logros: LogrosPasaporte;
}

/**
 * Logros del evento en el pasaporte (Spec 12, US-12.5; Spec 17, US-17.6): una cuadrícula arriba
 * del pasaporte con todos los logros desde el principio. Los conseguidos van en color con ✓; los
 * bloqueados, en gris con 🔒 y la pista para conseguirlos. El estado se dice con texto e icono, no
 * solo con color.
 */
export default function PassportLogros({ logros }: Props) {
  const { conseguidos, pendientes } = logros;
  const total = conseguidos.length + pendientes.length;

  return (
    <View style={styles.contenedor}>
      <Text style={styles.titulo} accessibilityRole="header">
        {total === 0 ? 'Logros' : `Logros ${conseguidos.length} de ${total}`}
      </Text>
      {total === 0 ? (
        <Text style={styles.vacio}>Este evento aún no tiene logros</Text>
      ) : (
        <View style={styles.cuadricula}>
          {conseguidos.map((logro) => (
            <CasillaLogro key={logro.id} logro={logro} conseguido />
          ))}
          {pendientes.map((logro) => (
            <CasillaLogro key={logro.id} logro={logro} conseguido={false} />
          ))}
        </View>
      )}
    </View>
  );
}

function CasillaLogro({ logro, conseguido }: { logro: EventAchievement; conseguido: boolean }) {
  const estado = conseguido ? 'Conseguido' : 'Bloqueado';
  const pista = logro.stand_id ? 'Sella su stand' : 'Entra en la sala';
  const descripcion = logro.descripcion ? ` ${logro.descripcion}.` : '';
  return (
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
  );
}

const styles = StyleSheet.create({
  contenedor: { marginTop: 12, marginBottom: 4, marginHorizontal: 6, gap: 8 },
  titulo: { fontSize: 18, fontWeight: '700', color: '#17332D' },
  vacio: { fontSize: 15, color: '#304A44' },
  cuadricula: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  casilla: {
    width: '31%',
    minWidth: 96,
    flexGrow: 1,
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  casillaConseguida: { borderColor: '#13695F', backgroundColor: '#EEF7F4' },
  casillaBloqueada: { borderColor: '#C9D1CF', backgroundColor: '#F1F3F3' },
  icono: { fontSize: 24, color: '#13695F' },
  nombre: { fontSize: 14, fontWeight: '600', color: '#17332D', textAlign: 'center' },
  nombreBloqueado: { color: '#4A5653' },
  estado: { fontSize: 12, color: '#4A5653', textAlign: 'center' },
  estadoConseguido: { color: '#13695F', fontWeight: '700' },
});
