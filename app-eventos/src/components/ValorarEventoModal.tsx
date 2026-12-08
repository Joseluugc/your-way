import { useState } from 'react';
import { AccessibilityInfo, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { EventoDelPerfil } from '../domain/auth/authTypes';
import { MAX_COMENTARIO, contarCaracteres } from '../domain/gamification/eventRating';
import type { EstrellasValoracion } from '../domain/gamification/passportView';
import { useEnviarValoracionEvento } from '../hooks/useValoracionEvento';
import SelectorEstrellas from './SelectorEstrellas';

import { colores, fuentes } from '../theme';
interface ValorarEventoModalProps {
  /** Evento que se valora y el rol que tenía la persona en él; `null` cierra el modal. */
  evento: EventoDelPerfil | null;
  /** Se llama con «Ahora no», con el botón atrás y tras guardar la valoración. */
  onCerrar: () => void;
}

const AVISO_LARGO = `El comentario no puede superar los ${MAX_COMENTARIO} caracteres.`;

/** Caracteres que cuentan, como en el dominio: los espacios de los extremos no cuentan. */
const caracteresDe = (texto: string): number => contarCaracteres(texto.trim());

/**
 * Valorar el evento (Spec 14b, US-14b.5): cinco estrellas, comentario opcional con contador
 * «N/500» y «Enviar». Lo abren el pasaporte y el aviso de `unirse` tras la finalización.
 */
export default function ValorarEventoModal({ evento, onCerrar }: ValorarEventoModalProps) {
  return (
    <Modal visible={evento !== null} transparent animationType="fade" onRequestClose={onCerrar}>
      <View style={styles.fondo}>
        <View style={styles.ventana} accessibilityViewIsModal>
          {/* `key`: otro evento empieza con el formulario vacío. */}
          {evento ? <Formulario key={evento.id} evento={evento} onCerrar={onCerrar} /> : null}
        </View>
      </View>
    </Modal>
  );
}

function Formulario({ evento, onCerrar }: { evento: EventoDelPerfil; onCerrar: () => void }) {
  const [estrellas, setEstrellas] = useState<EstrellasValoracion | null>(null);
  const [comentario, setComentario] = useState('');
  const { enviar, enviando, error } = useEnviarValoracionEvento();
  const caracteres = caracteresDe(comentario);
  const demasiadoLargo = caracteres > MAX_COMENTARIO;

  // `accessibilityLiveRegion` solo anuncia en Android: en las dos plataformas se anuncia además al
  // pasar del límite y al volver a quedar por debajo (no con cada letra).
  const cambiarComentario = (texto: string) => {
    const antes = caracteresDe(comentario) > MAX_COMENTARIO;
    const n = caracteresDe(texto);
    const despues = n > MAX_COMENTARIO;
    if (despues !== antes) {
      const contador = `${n} de ${MAX_COMENTARIO} caracteres`;
      AccessibilityInfo.announceForAccessibility(despues ? `${contador}. ${AVISO_LARGO}` : contador);
    }
    setComentario(texto);
  };
  const enviarDesactivado = estrellas === null || demasiadoLargo || enviando;

  const alEnviar = async () => {
    if (estrellas === null || demasiadoLargo) return;
    if (await enviar(evento, estrellas, comentario)) onCerrar();
  };

  return (
    <>
      <Text style={styles.titulo} accessibilityRole="header">
        Valora {evento.titulo}
      </Text>
      <SelectorEstrellas valor={estrellas} onCambiar={setEstrellas} desactivado={enviando} />
      <Text style={styles.label}>Comentario (opcional)</Text>
      <TextInput
        style={styles.input}
        value={comentario}
        onChangeText={cambiarComentario}
        multiline
        editable={!enviando}
        placeholder="¿Qué mejorarías?"
        placeholderTextColor={colores.textoSuave}
        accessibilityLabel="Comentario opcional"
        accessibilityHint={`Máximo ${MAX_COMENTARIO} caracteres`}
      />
      <Text
        style={[styles.contador, demasiadoLargo && styles.contadorError]}
        accessibilityLabel={`${caracteres} de ${MAX_COMENTARIO} caracteres`}
        accessibilityLiveRegion="polite"
      >
        {caracteres}/{MAX_COMENTARIO}
      </Text>
      {demasiadoLargo ? (
        <Text style={styles.error} accessibilityRole="alert">
          {AVISO_LARGO}
        </Text>
      ) : null}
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
  ventana: { backgroundColor: colores.superficie, borderRadius: 12, padding: 20, gap: 10 },
  titulo: { fontSize: 20, fontFamily: fuentes.pixel, color: colores.texto, textAlign: 'center' },
  label: { fontSize: 15, fontWeight: '600', color: colores.texto },
  input: {
    minHeight: 96,
    borderWidth: 1,
    borderColor: colores.bordeControl,
    borderRadius: 8,
    padding: 10,
    fontSize: 15,
    color: colores.texto,
    textAlignVertical: 'top',
  },
  contador: { fontSize: 13, color: colores.textoSuave, textAlign: 'right' },
  contadorError: { color: colores.peligro, fontWeight: '700' },
  error: { fontSize: 15, color: colores.peligro, textAlign: 'center', fontWeight: '600' },
  botones: { flexDirection: 'row', gap: 12, marginTop: 4 },
  boton: { flex: 1, minHeight: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  primario: { backgroundColor: colores.primario },
  secundario: { borderWidth: 1, borderColor: colores.primario },
  desactivado: { backgroundColor: colores.bordeControl },
  textoPrimario: { fontSize: 16, color: colores.sobreNeon, fontWeight: '700' },
  textoSecundario: { fontSize: 16, color: colores.primario, fontWeight: '700' },
});
