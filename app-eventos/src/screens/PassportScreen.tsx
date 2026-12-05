import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import InsigniaCriticoStands from '../components/InsigniaCriticoStands';
import PassportHeader from '../components/PassportHeader';
import PassportStampCard from '../components/PassportStampCard';
import PassportStampDetailModal from '../components/PassportStampDetailModal';
import type { PassportScreenData } from '../domain/gamification/passportData';
import { calcularProgreso, type PassportStampCardData } from '../domain/gamification/passportView';
import { usePassport } from '../hooks/usePassport';

interface PassportViewProps {
  data: PassportScreenData;
}

/**
 * Vista presentacional del pasaporte (Spec 09a). Recibe sus datos por props desde
 * `usePassport` (Spec 14b), lo que permite probarla con datos de prueba.
 */
export function PassportView({ data }: PassportViewProps) {
  const [seleccionado, setSeleccionado] = useState<PassportStampCardData | null>(null);
  const progreso = calcularProgreso(data.sellos);
  const sinEstands = progreso.total === 0;

  const cabecera = (
    <View>
      <PassportHeader xpTotal={data.xpTotal} progreso={progreso} />
      {/* Sin stands no hay insignia (Spec 14b). */}
      {!sinEstands ? <InsigniaCriticoStands progreso={data.critico} /> : null}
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
          <Text style={styles.textoVacio}>Este evento aún no tiene estands</Text>
        </View>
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

/** Contenedor de la pestaña Pasaporte: lee SQLite con `usePassport` (Spec 14b, US-14b.1). */
export default function PassportScreen() {
  const { data, loading, error, refresh } = usePassport();

  if (error) {
    return (
      <View style={[styles.contenedor, styles.vacio]}>
        <Text style={styles.textoVacio}>{error}</Text>
        <Pressable accessibilityRole="button" onPress={refresh} style={styles.boton}>
          <Text style={styles.textoBoton}>Reintentar</Text>
        </Pressable>
      </View>
    );
  }

  if (loading && !data) {
    return (
      <View style={[styles.contenedor, styles.vacio]}>
        <ActivityIndicator size="large" color="#13695F" />
        <Text style={styles.textoVacio}>Cargando pasaporte…</Text>
      </View>
    );
  }

  if (!data) {
    return (
      <View style={[styles.contenedor, styles.vacio]}>
        <Text style={styles.textoVacio}>Únete a un evento para ver tu pasaporte</Text>
      </View>
    );
  }

  return <PassportView data={data} />;
}

const styles = StyleSheet.create({
  contenedor: { flex: 1, backgroundColor: '#FFFFFF' },
  lista: { padding: 10 },
  aviso: { fontSize: 15, color: '#304A44', textAlign: 'center', marginHorizontal: 6, marginVertical: 8 },
  vacio: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  textoVacio: { fontSize: 16, color: '#304A44', textAlign: 'center' },
  boton: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: '#13695F',
    justifyContent: 'center',
  },
  textoBoton: { fontSize: 16, color: '#FFFFFF', fontWeight: '700' },
});
