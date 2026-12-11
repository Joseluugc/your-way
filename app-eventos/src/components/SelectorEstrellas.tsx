import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import type { EstrellasValoracion } from '../domain/gamification/passportView';

import { colores } from '../theme';
interface SelectorEstrellasProps {
  valor: EstrellasValoracion | null;
  onCambiar: (estrellas: EstrellasValoracion) => void;
  desactivado?: boolean;
}

const ESTRELLAS: readonly EstrellasValoracion[] = [1, 2, 3, 4, 5];

function etiquetaEstrella(estrellas: EstrellasValoracion): string {
  return estrellas === 1 ? '1 estrella' : `${estrellas} estrellas`;
}

function textoNota(valor: EstrellasValoracion | null): string {
  return valor === null ? 'Elige de 1 a 5 estrellas' : `${valor} de 5 estrellas`;
}

/**
 * Selector de 1 a 5 estrellas (Spec 14b, US-14b.7). Cada estrella es un botón de al menos
 * 44 pt con su etiqueta y estado; la nota elegida se escribe con texto y se anuncia.
 */
export default function SelectorEstrellas({ valor, onCambiar, desactivado = false }: SelectorEstrellasProps) {
  const elegir = (estrellas: EstrellasValoracion) => {
    onCambiar(estrellas);
    AccessibilityInfo.announceForAccessibility(textoNota(estrellas));
  };

  return (
    <View style={styles.contenedor}>
      <View style={styles.fila}>
        {ESTRELLAS.map((estrellas) => {
          const llena = valor !== null && estrellas <= valor;
          return (
            <Pressable
              key={estrellas}
              accessibilityRole="button"
              accessibilityLabel={etiquetaEstrella(estrellas)}
              accessibilityState={{ selected: valor === estrellas, disabled: desactivado }}
              disabled={desactivado}
              onPress={() => elegir(estrellas)}
              style={styles.estrella}
              testID={`estrella-${estrellas}`}
            >
              <Text style={[styles.icono, llena ? styles.llena : styles.vacia]}>{llena ? '★' : '☆'}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.nota}>{textoNota(valor)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  contenedor: { alignItems: 'center', gap: 6 },
  fila: { flexDirection: 'row', gap: 4 },
  estrella: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  icono: { fontSize: 32 },
  llena: { color: colores.aviso },
  vacia: { color: colores.textoSuave },
  nota: { fontSize: 16, color: colores.texto, fontWeight: '600' },
});
