import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import MinijuegoReto from '../components/minijuegos/MinijuegoReto';
import { MINIJUEGOS } from '../domain/minijuegos/catalogo';

/** Id que no está en el catálogo: sirve para probar la pantalla «no disponible». */
const ID_DESCONOCIDO = 'gloton';

interface PartidaDev {
  juegoId: string;
  limiteSegundos?: number;
  /** `key` de `MinijuegoReto`: cambiarla monta una partida nueva. */
  numero: number;
}

/** Entero mayor que 0, o `undefined` si el campo está vacío. `null` = valor no válido. */
function leerLimite(texto: string): number | undefined | null {
  const limpio = texto.trim();
  if (limpio === '') return undefined;
  const valor = Number(limpio);
  return Number.isInteger(valor) && valor > 0 ? valor : null;
}

/**
 * Pantalla de prueba de los minijuegos (Spec 13b), solo en `__DEV__`, como la PoC de NFC.
 * Hace el papel de la pantalla del reto de la Spec 13: monta `MinijuegoReto`, muestra la
 * puntuación final y ofrece «Jugar otra vez» cambiando la `key`.
 */
export default function MinijuegosDevScreen() {
  const [limiteTexto, setLimiteTexto] = useState('');
  const [partida, setPartida] = useState<PartidaDev | null>(null);
  const [ultimaPuntuacion, setUltimaPuntuacion] = useState<number | null>(null);
  const [terminada, setTerminada] = useState(false);

  const limite = leerLimite(limiteTexto);

  const jugar = (juegoId: string) => {
    if (limite === null) return;
    setTerminada(false);
    setPartida((anterior) => ({
      juegoId,
      limiteSegundos: limite,
      numero: (anterior?.numero ?? 0) + 1,
    }));
  };

  if (partida) {
    return (
      <View style={styles.pantalla}>
        <MinijuegoReto
          key={partida.numero}
          juegoId={partida.juegoId}
          configuracion={{ limiteSegundos: partida.limiteSegundos }}
          onGameOver={(finalScore) => {
            setUltimaPuntuacion(finalScore);
            setTerminada(true);
          }}
          onSalir={() => setPartida(null)}
        />
        {terminada && (
          <View style={styles.barraFin}>
            <Boton etiqueta="Jugar otra vez" onPress={() => jugar(partida.juegoId)} />
            <Boton etiqueta="Volver" onPress={() => setPartida(null)} secundario />
          </View>
        )}
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.lista}>
      <Text style={styles.titulo} accessibilityRole="header">
        Minijuegos (desarrollo)
      </Text>
      <Text style={styles.ayuda}>
        Prueba los juegos del catálogo. Hace el papel de la pantalla del reto de la Spec 13.
      </Text>

      <Text style={styles.etiqueta}>Límite de tiempo en segundos (opcional)</Text>
      <TextInput
        value={limiteTexto}
        onChangeText={setLimiteTexto}
        keyboardType="number-pad"
        placeholder="Sin límite"
        accessibilityLabel="Límite de tiempo en segundos"
        style={styles.campo}
      />
      {limite === null && <Text style={styles.error}>Escribe un número entero mayor que 0.</Text>}

      {ultimaPuntuacion !== null && (
        <Text style={styles.puntuacion} testID="minijuegos-ultima-puntuacion">
          Última puntuación final: {ultimaPuntuacion}
        </Text>
      )}

      {MINIJUEGOS.map((juego) => (
        <Pressable
          key={juego.id}
          accessibilityRole="button"
          accessibilityLabel={`Jugar a ${juego.titulo}`}
          onPress={() => jugar(juego.id)}
          style={({ pressed }) => [styles.tarjeta, pressed && styles.pulsado]}
        >
          <Text style={styles.tituloJuego}>{juego.titulo}</Text>
          <Text style={styles.descripcion}>{juego.descripcion}</Text>
        </Pressable>
      ))}

      <Boton etiqueta={`Probar un id desconocido («${ID_DESCONOCIDO}»)`} onPress={() => jugar(ID_DESCONOCIDO)} secundario />
    </ScrollView>
  );
}

function Boton({ etiqueta, onPress, secundario }: { etiqueta: string; onPress(): void; secundario?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={etiqueta}
      onPress={onPress}
      style={({ pressed }) => [styles.boton, secundario && styles.botonSecundario, pressed && styles.pulsado]}
    >
      <Text style={[styles.textoBoton, secundario && styles.textoSecundario]}>{etiqueta}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pantalla: { flex: 1 },
  lista: { padding: 16, gap: 12 },
  titulo: { fontSize: 22, fontWeight: '700', color: '#1B2A26' },
  ayuda: { fontSize: 15, color: '#3F4F4A' },
  etiqueta: { fontSize: 15, fontWeight: '600', color: '#1B2A26' },
  campo: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: '#5A6A64',
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 16,
  },
  error: { color: '#7D2318', fontSize: 14 },
  puntuacion: { fontSize: 16, fontWeight: '700', color: '#13695F' },
  tarjeta: { borderWidth: 1, borderColor: '#13695F', borderRadius: 12, padding: 16, gap: 4 },
  tituloJuego: { fontSize: 18, fontWeight: '700', color: '#1B2A26' },
  descripcion: { fontSize: 15, color: '#3F4F4A' },
  barraFin: { flexDirection: 'row', gap: 12, padding: 12, backgroundColor: '#0a0a0f', justifyContent: 'center' },
  boton: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: '#13695F',
    alignItems: 'center',
    justifyContent: 'center',
  },
  botonSecundario: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#13695F' },
  textoBoton: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  textoSecundario: { color: '#13695F' },
  pulsado: { opacity: 0.7 },
});
