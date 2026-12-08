import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { MiembroEvento } from '../domain/eventos/membresia';

import { colores } from '../theme';
interface SelectorExpositorProps {
  /** Sin red no se puede listar a los miembros: solo se muestra el valor actual. */
  conectado: boolean;
  cargando: boolean;
  error: string | null;
  /** Miembros `EXHIBITOR` del evento (`expositoresDelEvento`). */
  expositores: readonly MiembroEvento[];
  /** `stands.owner_id` del borrador. */
  valor: string | null;
  onCambiar(expositor: MiembroEvento | null): void;
  onReintentar(): void;
}

/**
 * Selector del expositor de un stand (Spec 13, TASK-46). Sustituye al campo UUID libre de la
 * ficha del stand. La lista sale de `evento_miembros` y requiere red, como la gestión de miembros
 * (Spec 09b); sin red, el resto del stand se sigue editando.
 */
export default function SelectorExpositor({
  conectado,
  cargando,
  error,
  expositores,
  valor,
  onCambiar,
  onReintentar,
}: SelectorExpositorProps) {
  const actual = expositores.find((expositor) => expositor.userId === valor) ?? null;
  const nombreActual = valor === null ? 'Sin expositor' : (actual?.nombre ?? 'Expositor asignado');

  if (!conectado) {
    return (
      <View style={styles.bloque}>
        <Text style={styles.etiqueta}>Expositor: {nombreActual}</Text>
        <Text style={styles.aviso}>Necesitas conexión para cambiar el expositor</Text>
      </View>
    );
  }

  if (cargando) {
    return (
      <View style={styles.bloque}>
        <Text style={styles.etiqueta}>Expositor: {nombreActual}</Text>
        <Text style={styles.aviso}>Cargando expositores…</Text>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.bloque}>
        <Text style={styles.etiqueta}>Expositor: {nombreActual}</Text>
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reintentar la carga de expositores"
          onPress={onReintentar}
          style={styles.opcion}
        >
          <Text style={styles.textoOpcion}>Reintentar</Text>
        </Pressable>
      </View>
    );
  }

  const opciones: { clave: string; nombre: string; expositor: MiembroEvento | null }[] = [
    { clave: 'ninguno', nombre: 'Sin expositor', expositor: null },
    ...expositores.map((expositor) => ({ clave: expositor.userId, nombre: expositor.nombre, expositor })),
  ];

  return (
    <View style={styles.bloque} accessibilityRole="radiogroup" accessibilityLabel="Expositor del estand">
      <Text style={styles.etiqueta}>Expositor</Text>
      {valor !== null && actual === null ? (
        <Text style={styles.aviso}>El expositor actual ya no es expositor del evento.</Text>
      ) : null}
      {expositores.length === 0 ? (
        <Text style={styles.aviso}>No hay miembros con rol de expositor en el evento.</Text>
      ) : null}
      {opciones.map(({ clave, nombre, expositor }) => {
        const elegido = (expositor?.userId ?? null) === valor;
        return (
          <Pressable
            key={clave}
            accessibilityRole="radio"
            accessibilityLabel={nombre}
            accessibilityState={{ checked: elegido }}
            onPress={() => onCambiar(expositor)}
            style={[styles.opcion, elegido && styles.opcionElegida]}
          >
            <Text style={[styles.textoOpcion, elegido && styles.textoElegido]}>
              {elegido ? '● ' : '○ '}
              {nombre}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bloque: { gap: 6, marginVertical: 6 },
  etiqueta: { color: colores.texto, fontSize: 15, fontWeight: '600' },
  aviso: { color: colores.textoSuave, fontSize: 14 },
  error: { color: colores.peligro, fontSize: 14 },
  opcion: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colores.bordeControl,
  },
  opcionElegida: { borderColor: colores.primario, backgroundColor: colores.superficieAlta },
  textoOpcion: { color: colores.texto, fontSize: 15 },
  textoElegido: { color: colores.primario, fontWeight: '600' },
});
