import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { LIMITES_LOGRO, type BorradorLogro } from '../../domain/gamification/logrosEvento';

/** Borrador con una clave estable para la lista (los nuevos aún no tienen `id`). */
export interface BorradorLogroUi extends BorradorLogro {
  clave: string;
}

interface Props {
  logros: readonly BorradorLogroUi[];
  onCambiar: (logros: BorradorLogroUi[]) => void;
}

let siguienteClave = 0;

/** Clave local para un logro nuevo del formulario. */
export function nuevaClaveLogro(): string {
  siguienteClave += 1;
  return `logro-nuevo-${siguienteClave}`;
}

/**
 * Lista editable de logros de un stand o de una sala (Spec 12, US-12.4). Solo edita el borrador:
 * se valida y se guarda al guardar el stand o la sala.
 */
export default function EditorLogros({ logros, onCambiar }: Props) {
  const actualizar = (clave: string, cambio: Partial<BorradorLogro>) =>
    onCambiar(logros.map((logro) => (logro.clave === clave ? { ...logro, ...cambio } : logro)));

  return (
    <View style={styles.contenedor}>
      <Text style={styles.titulo}>Logros ({logros.length})</Text>
      {logros.length === 0 ? (
        <Text style={styles.ayuda}>Sin logros. Son opcionales y no dan XP.</Text>
      ) : null}
      {logros.map((logro, indice) => (
        <View key={logro.clave} style={styles.logro}>
          <TextInput
            accessibilityLabel={`Nombre del logro ${indice + 1}`}
            maxLength={LIMITES_LOGRO.nombreMax}
            onChangeText={(nombre) => actualizar(logro.clave, { nombre })}
            placeholder="Nombre del logro"
            style={styles.input}
            value={logro.nombre}
          />
          <TextInput
            accessibilityLabel={`Descripción del logro ${indice + 1}, opcional`}
            maxLength={LIMITES_LOGRO.descripcionMax}
            multiline
            onChangeText={(descripcion) => actualizar(logro.clave, { descripcion })}
            placeholder="Descripción (opcional)"
            style={styles.input}
            value={logro.descripcion}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Quitar el logro ${logro.nombre.trim() || indice + 1}`}
            onPress={() => onCambiar(logros.filter((otro) => otro.clave !== logro.clave))}
            style={styles.boton}
          >
            <Text style={styles.botonTexto}>Quitar logro</Text>
          </Pressable>
        </View>
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Añadir logro"
        onPress={() => onCambiar([...logros, { clave: nuevaClaveLogro(), nombre: '', descripcion: '' }])}
        style={styles.boton}
      >
        <Text style={styles.botonTexto}>＋ Añadir logro</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  contenedor: { marginTop: 10, gap: 6 },
  titulo: { color: '#243E39', fontSize: 12, fontWeight: '700' },
  ayuda: { color: '#526B63', fontSize: 11 },
  logro: {
    borderColor: '#D5DFDB',
    borderRadius: 8,
    borderWidth: 1,
    gap: 6,
    padding: 8,
  },
  input: {
    color: '#243E39',
    backgroundColor: '#FBFDFC',
    borderColor: '#7E8E88',
    borderRadius: 8,
    borderWidth: 1,
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  boton: {
    alignSelf: 'flex-start',
    backgroundColor: '#FFF0D7',
    borderRadius: 8,
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  botonTexto: { color: '#704B11', fontSize: 11, fontWeight: '700' },
});
