import { useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import PassportHeader from '../components/PassportHeader';
import PassportLogros from '../components/logros/PassportLogros';
import PassportStampCard from '../components/PassportStampCard';
import PassportStampDetailModal from '../components/PassportStampDetailModal';
import {
  calcularProgreso,
  type PassportStampCardData,
  type PassportViewData,
} from '../domain/gamification/passportView';
import { useLogrosPasaporte } from '../hooks/useLogrosPasaporte';
import { usePasaporte } from '../hooks/usePasaporte';
import { useAuth } from '../providers/AuthProvider';

interface PassportViewProps {
  data: PassportViewData;
  /** Contenido tras los sellos (los logros del evento, Spec 12). */
  pie?: ReactNode;
}

/** Vista presentacional del pasaporte (Spec 09a). Recibe sus datos por props. */
export function PassportView({ data, pie }: PassportViewProps) {
  const [seleccionado, setSeleccionado] = useState<PassportStampCardData | null>(null);
  const progreso = calcularProgreso(data.sellos, data.tramos);
  const sinEstands = progreso.total === 0;

  const cabecera = (
    <View>
      <PassportHeader xpTotal={data.xpTotal} progreso={progreso} />
      {!sinEstands && progreso.conseguidos === 0 ? (
        <Text style={styles.aviso}>Visita un estand y acerca tu móvil a su NFC para tu primer sello</Text>
      ) : null}
    </View>
  );

  if (sinEstands) {
    return (
      <View style={styles.contenedor}>
        <View style={styles.lista}>{cabecera}</View>
        <View style={styles.vacio}>
          <Text style={styles.textoVacio}>Aún no hay stands</Text>
        </View>
        {pie ? <View style={styles.lista}>{pie}</View> : null}
      </View>
    );
  }

  return (
    <View style={styles.contenedor}>
      <FlatList
        data={data.sellos}
        keyExtractor={(sello) => sello.standId}
        numColumns={2}
        ListHeaderComponent={cabecera}
        ListFooterComponent={pie ? <>{pie}</> : undefined}
        contentContainerStyle={styles.lista}
        renderItem={({ item, index }) => (
          <PassportStampCard
            card={item}
            indice={index}
            total={progreso.total}
            onPress={setSeleccionado}
          />
        )}
      />
      <PassportStampDetailModal card={seleccionado} onClose={() => setSeleccionado(null)} />
    </View>
  );
}

/**
 * Contenedor de la pestaña Pasaporte: sellos, progreso y logros del evento leídos de SQLite
 * (Spec 12, US-12.5 y US-12.6).
 */
export default function PassportScreen() {
  const { perfil } = useAuth();
  const userId = perfil?.id ?? null;
  const eventoId = perfil?.evento?.id ?? null;
  const pasaporte = usePasaporte(userId, eventoId);
  const logros = useLogrosPasaporte(userId, eventoId);

  if (!pasaporte) {
    return (
      <View style={[styles.contenedor, styles.vacio]}>
        <ActivityIndicator accessibilityLabel="Cargando el pasaporte" />
      </View>
    );
  }

  return <PassportView data={pasaporte} pie={<PassportLogros logros={logros} />} />;
}

const styles = StyleSheet.create({
  contenedor: { flex: 1, backgroundColor: '#FFFFFF' },
  lista: { padding: 10 },
  aviso: { fontSize: 15, color: '#304A44', textAlign: 'center', marginHorizontal: 6, marginVertical: 8 },
  vacio: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  textoVacio: { fontSize: 16, color: '#304A44', textAlign: 'center' },
});
