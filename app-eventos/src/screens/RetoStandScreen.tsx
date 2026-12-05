import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import ValorarStandModal from '../components/ValorarStandModal';
import MinijuegoReto from '../components/minijuegos/MinijuegoReto';
import { textoLogrosConseguidos } from '../domain/nfc/stampScan';
import { condicionReto } from '../domain/retos/condicion';
import { preguntaActual } from '../domain/retos/partidaCuestionario';
import { MAX_INTENTOS_RETO } from '../domain/retos/reto';
import { useRetoStand } from '../hooks/useRetoStand';

/** Segundos restantes a partir de los que se anuncia la cuenta atrás al lector de pantalla. */
const AVISO_SEGUNDOS = 5;

function volver() {
  if (router.canGoBack()) router.back();
  else router.replace('/escaner');
}

/**
 * Pantalla del reto de un estand (Spec 13, TASK-49), ruta `reto/[standId]`. Cuestionario con
 * preguntas barajadas y cuenta atrás opcional, o minijuego con `MinijuegoReto`. Si se supera,
 * se consigue el sello. Funciona sin conexión.
 */
export default function RetoStandScreen() {
  const { standId } = useLocalSearchParams<{ standId?: string }>();
  const reto = useRetoStand(typeof standId === 'string' ? standId : null);
  const { fase } = reto;
  // Tras superar el reto con un sello nuevo se ofrece valorar el estand, como en el escáner (TASK-53).
  // La valoración pide la sincronización (`useGamification().useCases.submitStandRating`).
  const [valoracionCerrada, setValoracionCerrada] = useState(false);
  const standParaValorar = fase.fase === 'superado' && fase.selloNuevo && !valoracionCerrada ? fase.stand : null;

  const salir = () => {
    void reto.salir().finally(volver);
  };

  if (fase.fase === 'minijuego' && reto.reto?.tipo === 'MINIJUEGO') {
    return (
      <SafeAreaView style={styles.juego}>
        <MinijuegoReto
          key={fase.partida}
          juegoId={reto.reto.minijuegoId}
          configuracion={reto.reto.limiteSegundos === null ? undefined : { limiteSegundos: reto.reto.limiteSegundos }}
          onListo={reto.minijuegoListo}
          onGameOver={reto.finMinijuego}
          onSalir={salir}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.pantalla}>
      <ScrollView contentContainerStyle={styles.contenido}>
        {reto.stand ? (
          <Text style={styles.estand} accessibilityRole="header">
            Reto de {reto.stand.name}
          </Text>
        ) : null}

        {fase.fase === 'cargando' || fase.fase === 'guardando' ? (
          <View style={styles.centrado}>
            <ActivityIndicator color="#13695F" accessibilityLabel={fase.fase === 'cargando' ? 'Cargando el reto' : 'Guardando el resultado'} />
          </View>
        ) : null}

        {fase.fase === 'no_disponible' ? (
          <View style={styles.bloque}>
            <Text style={styles.titulo}>{fase.titulo}</Text>
            <Text style={styles.texto}>{fase.mensaje}</Text>
            <Boton etiqueta="Volver al escáner" principal onPress={volver} />
          </View>
        ) : null}

        {fase.fase === 'intro' && reto.reto ? (
          <View style={styles.bloque}>
            <Text style={styles.texto}>{condicionReto(reto.reto)}</Text>
            <Text style={styles.intento}>
              Intento {fase.intento} de {MAX_INTENTOS_RETO}
            </Text>
            <Text style={styles.nota}>
              Al empezar se gasta el intento, también si sales a mitad o cierras la app.
            </Text>
            <Boton etiqueta="Empezar" principal onPress={reto.empezar} />
            <Boton etiqueta="Ahora no" onPress={volver} />
          </View>
        ) : null}

        {fase.fase === 'cuestionario' && reto.reto?.tipo === 'CUESTIONARIO' ? (
          <Pregunta
            partida={fase.partida}
            segundos={reto.reto.segundosPorPregunta}
            onResponder={reto.responder}
            onSalir={salir}
          />
        ) : null}

        {fase.fase === 'resultado' && reto.reto ? (
          <View style={styles.bloque}>
            <Text style={styles.titulo}>{fase.resultado === 'ABANDONADO' ? 'Reto abandonado' : 'Reto no superado'}</Text>
            {fase.aciertos !== null && reto.reto.tipo === 'CUESTIONARIO' ? (
              <Text style={styles.texto}>
                Has acertado {fase.aciertos} de {reto.reto.preguntas.length}. Necesitabas {reto.reto.aciertosMinimos}.
              </Text>
            ) : null}
            {fase.puntuacion !== null && reto.reto.tipo === 'MINIJUEGO' ? (
              <Text style={styles.texto}>
                Has conseguido {fase.puntuacion} puntos. Necesitabas {reto.reto.puntuacionMinima}.
              </Text>
            ) : null}
            <Text style={styles.intento}>
              {fase.intentosRestantes > 0
                ? `Te ${fase.intentosRestantes === 1 ? 'queda 1 intento' : `quedan ${fase.intentosRestantes} intentos`}.`
                : `Has agotado los ${MAX_INTENTOS_RETO} intentos de este reto.`}
            </Text>
            {fase.intentosRestantes > 0 ? <Boton etiqueta="Jugar otra vez" principal onPress={reto.jugarOtraVez} /> : null}
            <Boton etiqueta="Volver al escáner" onPress={volver} />
          </View>
        ) : null}

        {fase.fase === 'superado' ? (
          <View style={styles.bloque}>
            <Text style={styles.titulo}>¡Reto superado!</Text>
            <Text style={styles.texto}>
              Has conseguido el sello de {fase.stand.name}.{fase.xp !== null ? ` +${fase.xp} XP.` : ''}
              {textoLogrosConseguidos(fase.logros)}
            </Text>
            <ValorarStandModal stand={standParaValorar} onCerrar={() => setValoracionCerrada(true)} />
            <Boton etiqueta="Volver al escáner" principal onPress={volver} />
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function Pregunta({
  partida,
  segundos,
  onResponder,
  onSalir,
}: {
  partida: Parameters<typeof preguntaActual>[0];
  segundos: number | null;
  onResponder(opcion: number | null): void;
  onSalir(): void;
}) {
  const actual = preguntaActual(partida);
  if (!actual) return null;
  const { indice, pregunta } = actual;

  return (
    <View style={styles.bloque}>
      <Text style={styles.intento}>
        Pregunta {indice + 1} de {partida.preguntas.length}
      </Text>
      {segundos !== null ? (
        // `key`: cada pregunta reinicia la cuenta atrás.
        <CuentaAtras key={indice} segundos={segundos} onAgotada={() => onResponder(null)} />
      ) : null}
      <Text style={styles.titulo} accessibilityRole="header">
        {pregunta.enunciado}
      </Text>
      {pregunta.opciones.map((opcion, o) => (
        <Pressable
          key={`${indice}-${o}`}
          accessibilityRole="button"
          accessibilityLabel={opcion}
          accessibilityState={{ selected: false }}
          onPress={() => onResponder(o)}
          style={styles.opcion}
        >
          <Text style={styles.textoOpcion}>{opcion}</Text>
        </Pressable>
      ))}
      <Boton etiqueta="Salir del reto" accesibilidad="Salir del reto. Gasta el intento" onPress={onSalir} />
    </View>
  );
}

function CuentaAtras({ segundos, onAgotada }: { segundos: number; onAgotada(): void }) {
  const [restantes, setRestantes] = useState(segundos);
  const onAgotadaRef = useRef(onAgotada);
  useEffect(() => {
    onAgotadaRef.current = onAgotada;
  });

  useEffect(() => {
    const intervalo = setInterval(() => setRestantes((r) => Math.max(0, r - 1)), 1000);
    return () => clearInterval(intervalo);
  }, []);

  useEffect(() => {
    if (restantes === 0) onAgotadaRef.current();
    else if (restantes === AVISO_SEGUNDOS) AccessibilityInfo.announceForAccessibility(`Quedan ${AVISO_SEGUNDOS} segundos`);
  }, [restantes]);

  return (
    <Text style={[styles.cuenta, restantes <= AVISO_SEGUNDOS && styles.cuentaUrgente]} accessibilityLabel={`Quedan ${restantes} segundos`}>
      ⏱ {restantes} s
    </Text>
  );
}

function Boton({
  etiqueta,
  accesibilidad,
  principal,
  onPress,
}: {
  etiqueta: string;
  accesibilidad?: string;
  principal?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accesibilidad ?? etiqueta}
      onPress={onPress}
      style={[styles.boton, principal && styles.botonPrincipal]}
    >
      <Text style={[styles.textoBoton, principal && styles.textoBotonPrincipal]}>{etiqueta}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pantalla: { flex: 1, backgroundColor: '#F6F8F7' },
  juego: { flex: 1, backgroundColor: '#0a0a0f' },
  contenido: { padding: 16, gap: 16 },
  centrado: { paddingVertical: 32, alignItems: 'center' },
  bloque: { gap: 12 },
  estand: { color: '#1F2A27', fontSize: 20, fontWeight: '700' },
  titulo: { color: '#1F2A27', fontSize: 18, fontWeight: '700' },
  texto: { color: '#1F2A27', fontSize: 16 },
  intento: { color: '#13695F', fontSize: 16, fontWeight: '600' },
  nota: { color: '#3D4D47', fontSize: 14 },
  cuenta: { color: '#1F2A27', fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] },
  cuentaUrgente: { color: '#A12622' },
  opcion: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#6B7B75',
    backgroundColor: '#FFFFFF',
  },
  textoOpcion: { color: '#1F2A27', fontSize: 16 },
  boton: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#13695F',
    backgroundColor: '#FFFFFF',
  },
  botonPrincipal: { backgroundColor: '#13695F' },
  textoBoton: { color: '#13695F', fontSize: 16, fontWeight: '600' },
  textoBotonPrincipal: { color: '#FFFFFF' },
});
