import { useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import InsigniaCriticoStands from '../components/InsigniaCriticoStands';
import PassportHeader from '../components/PassportHeader';
import PassportLogros from '../components/logros/PassportLogros';
import PassportStampCard from '../components/PassportStampCard';
import PassportStampDetailModal from '../components/PassportStampDetailModal';
import RankingStands from '../components/RankingStands';
import TarjetaMiPulsera from '../components/TarjetaMiPulsera';
import ValorarEventoBloque from '../components/ValorarEventoBloque';
import ValorarStandModal, { type StandAValorar } from '../components/ValorarStandModal';
import type { PassportScreenData } from '../domain/gamification/passportData';
import { calcularProgreso, type PassportStampCardData } from '../domain/gamification/passportView';
import { useLogrosPasaporte } from '../hooks/useLogrosPasaporte';
import { usePassport } from '../hooks/usePassport';
import { useStandRanking, type RankingStandsData } from '../hooks/useStandRanking';
import { useAuth } from '../providers/AuthProvider';

import { colores, fuentes } from '../theme';
interface PassportViewProps {
  data: PassportScreenData;
  /** «Stands mejor valorados» (Spec 14b, US-14b.4); `null` mientras carga. */
  ranking?: RankingStandsData | null;
  /** Logros del evento, tras el progreso (Spec 12; arriba desde la Spec 17, US-17.6). */
  logros?: ReactNode;
  /** Contenido al principio de la cabecera (el acceso a «Mi pulsera», Spec 15). */
  aviso?: ReactNode;
}

/**
 * Vista presentacional del pasaporte (Spec 09a). Recibe sus datos por props desde
 * `usePassport` (Spec 14b), lo que permite probarla con datos de prueba.
 */
export function PassportView({ data, ranking = null, logros, aviso }: PassportViewProps) {
  const [seleccionado, setSeleccionado] = useState<PassportStampCardData | null>(null);
  const [paraValorar, setParaValorar] = useState<StandAValorar | null>(null);
  const progreso = calcularProgreso(data.sellos, data.tramos);

  // Sellada y sin valorar: se valora (Spec 14b, US-14b.2). El resto abre la ficha de solo lectura.
  const alPulsarTarjeta = (card: PassportStampCardData) => {
    if (card.estado === 'DESBLOQUEADO' && card.estrellas === null) {
      setParaValorar({ id: card.standId, name: card.standName });
    } else {
      setSeleccionado(card);
    }
  };
  const sinEstands = progreso.total === 0;

  const cabecera = (
    <View>
      {aviso}
      <PassportHeader progreso={progreso} />
      {logros}
      {/* Sin stands no hay insignia (Spec 14b). */}
      {!sinEstands ? <InsigniaCriticoStands progreso={data.critico} /> : null}
      {!sinEstands && ranking ? <RankingStands {...ranking} /> : null}
      <ValorarEventoBloque />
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
            onPress={alPulsarTarjeta}
          />
        )}
      />
      <PassportStampDetailModal card={seleccionado} onClose={() => setSeleccionado(null)} />
      <ValorarStandModal stand={paraValorar} onCerrar={() => setParaValorar(null)} />
    </View>
  );
}

/**
 * Contenedor de la pestaña Pasaporte: lee SQLite con `usePassport` (Spec 14b, US-14b.1) y
 * muestra los logros del evento arriba, tras el progreso (Spec 12, US-12.5; Spec 17, US-17.6).
 */
export default function PassportScreen() {
  const { perfil } = useAuth();
  const { data, loading, error, refresh } = usePassport();
  const ranking = useStandRanking();
  const logros = useLogrosPasaporte(perfil?.evento ? perfil.id : null, perfil?.evento?.id ?? null);

  if (error) {
    return (
      <View style={[styles.contenedor, styles.vacio]}>
        <Text style={styles.textoVacio}>{error}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reintentar"
          onPress={refresh}
          style={styles.boton}
        >
          <Text style={styles.textoBoton}>Reintentar</Text>
        </Pressable>
      </View>
    );
  }

  if (loading && !data) {
    return (
      <View style={[styles.contenedor, styles.vacio]}>
        <ActivityIndicator size="large" color={colores.primario} accessibilityLabel="Cargando el pasaporte" />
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

  return (
    <PassportView
      data={data}
      ranking={ranking}
      aviso={
        <>
          {perfil ? (
            <View style={styles.bienvenida}>
              <Text style={styles.saludo} accessibilityRole="header">
                {`Te damos la bienvenida, ${perfil.nombre}`}
              </Text>
              {perfil.evento ? <Text style={styles.evento}>{perfil.evento.titulo}</Text> : null}
            </View>
          ) : null}
          <TarjetaMiPulsera />
        </>
      }
      logros={<PassportLogros logros={logros} />}
    />
  );
}

const styles = StyleSheet.create({
  contenedor: { flex: 1, backgroundColor: colores.superficie },
  lista: { padding: 10 },
  bienvenida: { paddingHorizontal: 6, paddingTop: 8, paddingBottom: 4 },
  saludo: { fontSize: 22, fontFamily: fuentes.pixel, color: colores.texto },
  evento: { fontSize: 15, color: colores.textoSuave, marginTop: 2 },
  aviso: { fontSize: 15, color: colores.textoSuave, textAlign: 'center', marginHorizontal: 6, marginVertical: 8 },
  vacio: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  textoVacio: { fontSize: 16, color: colores.textoSuave, textAlign: 'center' },
  boton: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 2,
    backgroundColor: colores.primario,
    justifyContent: 'center',
  },
  textoBoton: { fontSize: 15, color: colores.sobreNeon, fontFamily: fuentes.pixel },
});
