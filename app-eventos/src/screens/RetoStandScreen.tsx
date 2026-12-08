import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import ValorarStandModal from '../components/ValorarStandModal';
import MinijuegoReto from '../components/minijuegos/MinijuegoReto';
import { textoAgotado, textoLogrosConseguidos } from '../domain/nfc/stampScan';
import { condicionReto } from '../domain/retos/condicion';
import { preguntaEnPantalla, ultimaRespondida, type PartidaCuestionario } from '../domain/retos/partidaCuestionario';
import { MAX_INTENTOS_POR_TIPO, type TipoReto } from '../domain/retos/reto';
import { useRetoStand } from '../hooks/useRetoStand';

import { colores, fuentes } from '../theme';
/** Segundos restantes a partir de los que se anuncia la cuenta atrás al lector de pantalla. */
const AVISO_SEGUNDOS = 5;

/** Tipo de reto elegido en el escáner (`?tipo=`), o `null` si falta o no es válido. */
function tipoDeRuta(tipo: string | undefined): TipoReto | null {
  return tipo === 'CUESTIONARIO' || tipo === 'MINIJUEGO' ? tipo : null;
}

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
  const { standId, tipo } = useLocalSearchParams<{ standId?: string; tipo?: string }>();
  const reto = useRetoStand(typeof standId === 'string' ? standId : null, tipoDeRuta(tipo));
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
            <ActivityIndicator color={colores.primario} accessibilityLabel={fase.fase === 'cargando' ? 'Cargando el reto' : 'Guardando el resultado'} />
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
              Intento {fase.intento} de {fase.maxIntentos}
            </Text>
            {fase.bloqueaOtro ? (
              <Text style={styles.nota}>Si empiezas este reto, no podrás jugar el otro de este estand.</Text>
            ) : null}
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
            onSiguiente={reto.siguiente}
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
                : textoAgotado(MAX_INTENTOS_POR_TIPO[reto.reto.tipo])}
            </Text>
            {fase.intentosRestantes > 0 ? <Boton etiqueta="Jugar otra vez" principal onPress={reto.jugarOtraVez} /> : null}
            <Boton etiqueta="Volver al escáner" onPress={volver} />
          </View>
        ) : null}

        {fase.fase === 'superado' ? (
          <View style={styles.bloque}>
            <Text style={styles.titulo}>¡Reto superado!</Text>
            {fase.aciertos !== null && reto.reto?.tipo === 'CUESTIONARIO' ? (
              <Text style={styles.texto}>
                Has acertado {fase.aciertos} de {reto.reto.preguntas.length}.
              </Text>
            ) : null}
            <Text style={styles.texto}>
              Has conseguido el sello de {fase.stand.name}.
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

/** Texto de la revisión de una respuesta (Spec 17, US-17.3). */
function textoRevision(revision: NonNullable<PartidaCuestionario['revision']>): string {
  if (revision.acierto) return '¡Correcto!';
  return revision.opcionElegida === null ? 'Se acabó el tiempo' : 'Incorrecto';
}

function Pregunta({
  partida,
  segundos,
  onResponder,
  onSiguiente,
  onSalir,
}: {
  partida: PartidaCuestionario;
  segundos: number | null;
  onResponder(opcion: number | null): void;
  onSiguiente(): void;
  onSalir(): void;
}) {
  const actual = preguntaEnPantalla(partida);
  if (!actual) return null;
  const { indice, pregunta } = actual;
  const { revision } = partida;

  return (
    <View style={styles.bloque}>
      <Text style={styles.intento}>
        Pregunta {indice + 1} de {partida.preguntas.length}
      </Text>
      {segundos !== null && !revision ? (
        // `key`: cada pregunta reinicia la cuenta atrás. Se para mientras se revisa la respuesta.
        <CuentaAtras key={indice} segundos={segundos} onAgotada={() => onResponder(null)} />
      ) : null}
      <Text style={styles.titulo} accessibilityRole="header">
        {pregunta.enunciado}
      </Text>
      {pregunta.opciones.map((opcion, o) => {
        const esCorrecta = revision !== null && o === revision.opcionCorrecta;
        const esFallada = revision !== null && !revision.acierto && o === revision.opcionElegida;
        const sufijo = esCorrecta ? ', respuesta correcta' : esFallada ? ', tu respuesta, incorrecta' : '';
        return (
          <Pressable
            key={`${indice}-${o}`}
            testID={`opcion-${o}`}
            accessibilityRole="button"
            accessibilityLabel={`${opcion}${sufijo}`}
            accessibilityState={{ selected: revision !== null && o === revision.opcionElegida, disabled: revision !== null }}
            disabled={revision !== null}
            onPress={() => onResponder(o)}
            style={[styles.opcion, esCorrecta && styles.opcionCorrecta, esFallada && styles.opcionFallada]}
          >
            <Text style={styles.textoOpcion}>
              {esCorrecta ? '✓ ' : esFallada ? '✗ ' : ''}
              {opcion}
            </Text>
          </Pressable>
        );
      })}
      {revision ? (
        <>
          <Text
            style={[styles.revision, revision.acierto ? styles.revisionAcierto : styles.revisionFallo]}
            accessibilityLiveRegion="polite"
          >
            {textoRevision(revision)}
          </Text>
          <Boton
            etiqueta={ultimaRespondida(partida) ? 'Ver resultado' : 'Siguiente'}
            principal
            onPress={onSiguiente}
          />
        </>
      ) : (
        <Boton etiqueta="Salir del reto" accesibilidad="Salir del reto. Gasta el intento" onPress={onSalir} />
      )}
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
  pantalla: { flex: 1, backgroundColor: colores.superficieAlta },
  juego: { flex: 1, backgroundColor: colores.superficieAlta },
  contenido: { padding: 16, gap: 16 },
  centrado: { paddingVertical: 32, alignItems: 'center' },
  bloque: { gap: 12 },
  estand: { color: colores.texto, fontSize: 20, fontWeight: '700' },
  titulo: { color: colores.texto, fontSize: 18, fontFamily: fuentes.pixel },
  texto: { color: colores.texto, fontSize: 16 },
  intento: { color: colores.primario, fontSize: 16, fontWeight: '600' },
  nota: { color: colores.textoSuave, fontSize: 14 },
  cuenta: { color: colores.texto, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] },
  cuentaUrgente: { color: colores.peligro },
  opcion: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colores.bordeControl,
    backgroundColor: colores.superficie,
  },
  opcionCorrecta: { borderWidth: 2, borderColor: colores.exito, backgroundColor: colores.superficieAlta },
  opcionFallada: { borderWidth: 2, borderColor: colores.peligro, backgroundColor: colores.superficieAlta },
  textoOpcion: { color: colores.texto, fontSize: 16 },
  revision: { fontSize: 18, fontWeight: '700' },
  revisionAcierto: { color: colores.exito },
  revisionFallo: { color: colores.peligro },
  boton: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colores.primario,
    backgroundColor: colores.superficie,
  },
  botonPrincipal: { backgroundColor: colores.primario },
  textoBoton: { color: colores.primario, fontSize: 16, fontWeight: '600' },
  textoBotonPrincipal: { color: colores.sobreNeon },
});
