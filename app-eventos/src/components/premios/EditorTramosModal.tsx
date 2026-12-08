import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MapRepository } from '../../database/MapRepository';
import { PrizeTierRepository } from '../../database/PrizeTierRepository';
import {
  LIMITE_PREMIO,
  PremioError,
  calcularCambiosTramos,
  type BorradorTramo,
} from '../../domain/gamification/premios';
import type { PrizeTier } from '../../domain/gamification/types';
import { generateUuidV4 } from '../../domain/map/manageStand';
import { syncMapAndOccupancy } from '../../domain/map/syncMapAndOccupancy';
import { ensureSession } from '../../lib/supabase';
import { SupabaseMapDataSource } from '../../sync/supabaseMapDataSource';
import { useAuth } from '../../providers/AuthProvider';

import { colores, fuentes } from '../../theme';
interface BorradorTramoUi extends BorradorTramo {
  clave: string;
}

interface Props {
  eventoId: string;
  onClose: () => void;
}

let siguienteClave = 0;
const nuevaClave = () => `tramo-nuevo-${++siguienteClave}`;

const aBorrador = (tramo: PrizeTier): BorradorTramoUi => ({
  clave: tramo.id,
  id: tramo.id,
  porcentaje: String(tramo.porcentaje_minimo),
  premio: tramo.premio,
});

/**
 * Editor de los tramos de premio del evento (Spec 12, US-12.7). Lo abren el `STAFF` del evento y
 * el `ADMIN` organizador desde Resumen. Guarda en SQLite como `PENDING` (funciona sin conexión) y
 * pide subirlos; si no hay red, se suben en la próxima sincronización del mapa. Se monta al abrirlo:
 * cada apertura parte de los tramos guardados.
 */
export default function EditorTramosModal({ eventoId, onClose }: Props) {
  const database = useSQLiteContext();
  const { perfil } = useAuth();
  const [actuales, setActuales] = useState<PrizeTier[] | null>(null);
  const [borradores, setBorradores] = useState<BorradorTramoUi[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let activo = true;
    new PrizeTierRepository(database)
      .getTramos(eventoId)
      .then((tramos) => {
        if (!activo) return;
        setActuales(tramos);
        setBorradores(tramos.map(aBorrador));
      })
      .catch((carga: unknown) => {
        console.warn('No se pudieron leer los tramos de premio.', carga);
        if (activo) setError('No se pudieron leer los tramos de premio.');
      });
    return () => {
      activo = false;
    };
  }, [database, eventoId]);

  const actualizar = (clave: string, cambio: Partial<BorradorTramo>) =>
    setBorradores((lista) => lista.map((t) => (t.clave === clave ? { ...t, ...cambio } : t)));

  const guardar = async () => {
    if (!actuales) return;
    let cambios;
    try {
      cambios = calcularCambiosTramos(actuales, borradores, eventoId, generateUuidV4);
    } catch (validacion: unknown) {
      setError(validacion instanceof PremioError ? validacion.message : 'Los tramos no son válidos.');
      return;
    }
    setGuardando(true);
    try {
      await new PrizeTierRepository(database).guardarCambios(cambios);
      // Subida en segundo plano: si falla, los tramos siguen PENDING y se reintenta con el mapa.
      void ensureSession()
        .then((conSesion) =>
          syncMapAndOccupancy(
            new MapRepository(database),
            new SupabaseMapDataSource(),
            conSesion,
            undefined,
            eventoId,
            perfil
              ? { userId: perfil.id, esOrganizador: perfil.rol === 'ADMIN' }
              : undefined,
          ),
        )
        .catch((subida: unknown) => console.warn('No se pudieron subir los tramos; se reintentará.', subida));
      onClose();
    } catch (guardado: unknown) {
      console.warn('No se pudieron guardar los tramos de premio.', guardado);
      setError('No se pudieron guardar los tramos de premio.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.pantalla}>
        <View style={styles.cabecera}>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancelar y cerrar los premios" onPress={onClose} hitSlop={8}>
            <Text style={styles.enlace}>Cancelar</Text>
          </Pressable>
          <Text style={styles.titulo} accessibilityRole="header">
            Premios de salida
          </Text>
          <View style={styles.hueco} />
        </View>
        <ScrollView contentContainerStyle={styles.contenido} keyboardShouldPersistTaps="handled">
          <Text style={styles.ayuda}>
            Cada asistente recibe a la salida un solo premio: el del tramo más alto que alcance según el
            porcentaje de stands sellados. Un tramo del 0 % premia a todos.
          </Text>
          {actuales === null && !error ? <ActivityIndicator color={colores.primario} accessibilityLabel="Cargando tramos" /> : null}
          {actuales !== null && borradores.length === 0 ? (
            <Text style={styles.ayuda}>Sin tramos: nadie recibirá premio a la salida.</Text>
          ) : null}
          {borradores.map((tramo, indice) => (
            <View key={tramo.clave} style={styles.tramo}>
              <View style={styles.fila}>
                <TextInput
                  accessibilityLabel={`Porcentaje mínimo del tramo ${indice + 1}`}
                  keyboardType="number-pad"
                  maxLength={3}
                  onChangeText={(porcentaje) => actualizar(tramo.clave, { porcentaje })}
                  placeholder="0–100"
                  style={[styles.input, styles.porcentaje]}
                  value={tramo.porcentaje}
                />
                <Text style={styles.simbolo}>%</Text>
                <TextInput
                  accessibilityLabel={`Premio del tramo ${indice + 1}`}
                  maxLength={LIMITE_PREMIO}
                  onChangeText={(premio) => actualizar(tramo.clave, { premio })}
                  placeholder="Premio (p. ej. Camiseta)"
                  style={[styles.input, styles.premio]}
                  value={tramo.premio}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Quitar el tramo ${tramo.premio.trim() || indice + 1}`}
                onPress={() => setBorradores((lista) => lista.filter((otro) => otro.clave !== tramo.clave))}
                style={styles.botonSecundario}
              >
                <Text style={styles.botonSecundarioTexto}>Quitar tramo</Text>
              </Pressable>
            </View>
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Añadir tramo"
            disabled={actuales === null}
            onPress={() => setBorradores((lista) => [...lista, { clave: nuevaClave(), porcentaje: '', premio: '' }])}
            style={styles.botonSecundario}
          >
            <Text style={styles.botonSecundarioTexto}>＋ Añadir tramo</Text>
          </Pressable>
          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Guardar tramos de premio"
            accessibilityState={{ disabled: guardando || actuales === null, busy: guardando }}
            disabled={guardando || actuales === null}
            onPress={() => void guardar()}
            style={[styles.botonPrincipal, (guardando || actuales === null) && styles.desactivado]}
          >
            <Text style={styles.botonPrincipalTexto}>{guardando ? 'Guardando…' : 'Guardar'}</Text>
          </Pressable>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pantalla: { flex: 1, backgroundColor: colores.superficieAlta },
  cabecera: {
    alignItems: 'center',
    borderBottomColor: colores.borde,
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 16,
  },
  enlace: { color: colores.primario, fontSize: 16, fontWeight: '600' },
  titulo: { color: colores.texto, fontSize: 18, fontFamily: fuentes.pixel },
  hueco: { width: 70 },
  contenido: { gap: 12, padding: 20 },
  ayuda: { color: colores.textoSuave, fontSize: 14 },
  tramo: { backgroundColor: colores.superficie, borderColor: colores.borde, borderRadius: 10, borderWidth: 1, gap: 8, padding: 12 },
  fila: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  input: {
    backgroundColor: colores.superficieAlta,
    borderColor: colores.bordeControl,
    borderRadius: 8,
    borderWidth: 1,
    color: colores.texto,
    fontSize: 15,
    minHeight: 44,
    paddingHorizontal: 10,
  },
  porcentaje: { width: 70 },
  simbolo: { color: colores.texto, fontSize: 15, fontWeight: '700' },
  premio: { flex: 1 },
  botonSecundario: {
    alignSelf: 'flex-start',
    backgroundColor: colores.superficieAlta,
    borderRadius: 8,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 12,
  },
  botonSecundarioTexto: { color: colores.aviso, fontSize: 14, fontWeight: '700' },
  error: { color: colores.peligro, fontSize: 14 },
  botonPrincipal: { alignItems: 'center', backgroundColor: colores.primario, borderRadius: 10, paddingVertical: 14 },
  botonPrincipalTexto: { color: colores.sobreNeon, fontSize: 16, fontWeight: '700' },
  desactivado: { opacity: 0.5 },
});
