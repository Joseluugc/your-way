import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { EstrellasValoracion } from '../domain/gamification/passportView';
import { useValorarStand } from '../hooks/useValorarStand';
import SelectorEstrellas from './SelectorEstrellas';

import { colores, fuentes } from '../theme';
/** Stand que se valora: mismo contenido que `StampedStand` (escáner) y `StandSinValorar` (pasaporte). */
export interface StandAValorar {
  id: string;
  name: string;
}

interface ValorarStandModalProps {
  /** Stand sellado y sin valorar; `null` cierra el modal. */
  stand: StandAValorar | null;
  /** Se llama con «Ahora no», con el botón atrás y tras guardar la valoración. */
  onCerrar: () => void;
}

/**
 * Valorar un stand sellado (Spec 14b, US-14b.2). Lo abren el pasaporte y, tras el sello, el
 * escáner (#31): `<ValorarStandModal stand={standParaValorar} onCerrar={cerrarValoracion} />`.
 */
export default function ValorarStandModal({ stand, onCerrar }: ValorarStandModalProps) {
  return (
    <Modal visible={stand !== null} transparent animationType="fade" onRequestClose={onCerrar}>
      <View style={styles.fondo}>
        <View style={styles.ventana} accessibilityViewIsModal>
          {/* `key`: otro stand empieza sin estrella elegida ni error. */}
          {stand ? <FormularioValoracion key={stand.id} stand={stand} onCerrar={onCerrar} /> : null}
        </View>
      </View>
    </Modal>
  );
}

function FormularioValoracion({ stand, onCerrar }: { stand: StandAValorar; onCerrar: () => void }) {
  const [estrellas, setEstrellas] = useState<EstrellasValoracion | null>(null);
  const { enviar, enviando, error } = useValorarStand();
  const enviarDesactivado = estrellas === null || enviando;

  const alEnviar = async () => {
    if (estrellas === null) return;
    if (await enviar(stand.id, estrellas)) onCerrar();
  };

  return (
    <>
      <Text style={styles.titulo} accessibilityRole="header">
        {stand.name}
      </Text>
      <Text style={styles.texto}>¿Qué te ha parecido este estand?</Text>
      <SelectorEstrellas valor={estrellas} onCambiar={setEstrellas} desactivado={enviando} />
      {error ? (
        <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      <View style={styles.botones}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ahora no"
          disabled={enviando}
          accessibilityState={{ disabled: enviando }}
          onPress={onCerrar}
          style={[styles.boton, styles.secundario]}
        >
          <Text style={styles.textoSecundario}>Ahora no</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Enviar"
          disabled={enviarDesactivado}
          accessibilityState={{ disabled: enviarDesactivado }}
          onPress={() => void alEnviar()}
          style={[styles.boton, styles.primario, enviarDesactivado && styles.desactivado]}
        >
          <Text style={styles.textoPrimario}>{enviando ? 'Enviando…' : 'Enviar'}</Text>
        </Pressable>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  fondo: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.5)', justifyContent: 'center', padding: 24 },
  ventana: { backgroundColor: colores.superficie, borderRadius: 12, padding: 20, gap: 12 },
  titulo: { fontSize: 20, fontFamily: fuentes.pixel, color: colores.texto, textAlign: 'center' },
  texto: { fontSize: 15, color: colores.textoSuave, textAlign: 'center' },
  error: { fontSize: 15, color: colores.peligro, textAlign: 'center', fontWeight: '600' },
  botones: { flexDirection: 'row', gap: 12, marginTop: 4 },
  boton: { flex: 1, minHeight: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  primario: { backgroundColor: colores.primario },
  secundario: { borderWidth: 1, borderColor: colores.primario },
  desactivado: { backgroundColor: colores.bordeControl },
  textoPrimario: { fontSize: 16, color: colores.sobreNeon, fontWeight: '700' },
  textoSecundario: { fontSize: 16, color: colores.primario, fontWeight: '700' },
});
