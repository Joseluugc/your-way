import { StyleSheet, Text, View } from 'react-native';
import type { LogrosPasaporte } from '../../domain/gamification/logrosConseguidos';
import type { EventAchievement } from '../../domain/gamification/logrosEvento';

interface Props {
  logros: LogrosPasaporte;
}

/**
 * Logros del evento en el pasaporte (Spec 12, US-12.5): los conseguidos y los que faltan, todos
 * visibles desde el principio. El estado se dice con texto e icono, no solo con color.
 */
export default function PassportLogros({ logros }: Props) {
  const { conseguidos, pendientes } = logros;
  if (conseguidos.length === 0 && pendientes.length === 0) return null;
  const total = conseguidos.length + pendientes.length;

  return (
    <View style={styles.contenedor}>
      <Text style={styles.titulo} accessibilityRole="header">
        Logros ({conseguidos.length} de {total})
      </Text>
      {conseguidos.map((logro) => (
        <FilaLogro key={logro.id} logro={logro} conseguido />
      ))}
      {pendientes.map((logro) => (
        <FilaLogro key={logro.id} logro={logro} conseguido={false} />
      ))}
    </View>
  );
}

function FilaLogro({ logro, conseguido }: { logro: EventAchievement; conseguido: boolean }) {
  const estado = conseguido ? 'Conseguido' : 'Por conseguir';
  const origen = logro.stand_id ? 'Sella su stand' : 'Entra en la sala';
  return (
    <View
      style={[styles.fila, conseguido && styles.filaConseguida]}
      accessible
      accessibilityLabel={`${logro.nombre}, ${estado.toLowerCase()}.${logro.descripcion ? ` ${logro.descripcion}.` : ''}${conseguido ? '' : ` ${origen}.`}`}
    >
      <Text style={[styles.icono, conseguido && styles.iconoConseguido]}>{conseguido ? '✓' : '○'}</Text>
      <View style={styles.textos}>
        <Text style={styles.nombre}>{logro.nombre}</Text>
        {logro.descripcion ? <Text style={styles.descripcion}>{logro.descripcion}</Text> : null}
        <Text style={styles.estado}>{conseguido ? estado : `${estado} · ${origen}`}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  contenedor: { marginTop: 16, marginHorizontal: 6, gap: 8 },
  titulo: { fontSize: 18, fontWeight: '700', color: '#17332D' },
  fila: {
    flexDirection: 'row',
    gap: 10,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#DCE5E2',
    backgroundColor: '#FFFFFF',
  },
  filaConseguida: { borderColor: '#13695F', backgroundColor: '#EEF7F4' },
  icono: { fontSize: 20, width: 24, textAlign: 'center', color: '#5B6F6A' },
  iconoConseguido: { color: '#13695F', fontWeight: '700' },
  textos: { flex: 1, gap: 2 },
  nombre: { fontSize: 16, fontWeight: '600', color: '#17332D' },
  descripcion: { fontSize: 14, color: '#304A44' },
  estado: { fontSize: 13, color: '#304A44' },
});
