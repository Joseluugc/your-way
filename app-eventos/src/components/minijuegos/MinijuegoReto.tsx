import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import { obtenerMinijuego, type CodigoTecla, type MinijuegoMeta } from '../../domain/minijuegos/catalogo';
import {
  acabaDeTerminar,
  crearEstadoInicial,
  reducirPartida,
  TIMEOUT_CARGA_MS,
} from '../../domain/minijuegos/estadoPartida';
import {
  parsearMensajeDesdeJuego,
  serializarMensajeHaciaJuego,
  type HudMinijuego,
  type MensajeHaciaJuego,
} from '../../domain/minijuegos/mensajes';
import { JUEGOS_HTML } from '../../minijuegos/generado/juegosHtml';
import ControlesTactiles from './ControlesTactiles';

import { colores, fuentes } from '../../theme';
export interface ConfiguracionMinijuego {
  /** Entero mayor que 0. Sin valor = sin límite. */
  limiteSegundos?: number;
}

export interface MinijuegoRetoProps {
  /** `string` y no `IdMinijuego`: llega de la base de datos y puede ser de otra versión. */
  juegoId: string;
  configuracion?: ConfiguracionMinijuego;
  /** Como mucho una vez por montaje. Para otra partida, el padre cambia la `key`. */
  onGameOver(finalScore: number): void;
  onHud?(hud: HudMinijuego): void;
  /**
   * El juego ha avisado de que está listo y empieza la partida (como mucho una vez por montaje).
   * La pantalla del reto registra aquí el intento (Spec 13): un error antes no gasta intento.
   */
  onListo?(): void;
  /** Solo avisa. Si salir cuenta como intento lo decide la pantalla del reto (Spec 13). */
  onSalir(): void;
}

const FONDO = '#0a0a0f';

/** Solo se permite la carga inicial del HTML incluido: nunca se navega a otra URL. */
function esCargaInicial(peticion: WebViewNavigation): boolean {
  return peticion.url === 'about:blank' || peticion.url.startsWith('data:');
}

function formatearTiempo(segundos: number): string {
  const minutos = Math.floor(segundos / 60);
  return `${minutos}:${String(segundos % 60).padStart(2, '0')}`;
}

/**
 * Componente común de los minijuegos del reto (Spec 13b). Ejecuta el juego del catálogo en una
 * WebView con su HTML incluido en la app (funciona sin conexión) y devuelve la puntuación final.
 * La pantalla del reto no sabe qué juego se ejecuta.
 */
export default function MinijuegoReto(props: MinijuegoRetoProps) {
  const meta = obtenerMinijuego(props.juegoId);
  // «Reintentar» tras un error de carga monta una partida nueva; la anterior no llegó a empezar.
  const [carga, setCarga] = useState(0);

  if (!meta) {
    return (
      <View style={[styles.contenedor, styles.centrado]} testID="minijuego-no-disponible">
        <Text style={styles.titulo} accessibilityRole="header">
          Juego no disponible
        </Text>
        <Text style={styles.texto}>Este reto necesita una versión más reciente de la app.</Text>
        <Boton etiqueta="Salir" onPress={props.onSalir} />
      </View>
    );
  }

  return <Partida key={carga} {...props} meta={meta} onReintentar={() => setCarga((n) => n + 1)} />;
}

interface PartidaProps extends MinijuegoRetoProps {
  meta: MinijuegoMeta;
  onReintentar(): void;
}

function Partida({ meta, configuracion, onGameOver, onHud, onListo, onSalir, onReintentar }: PartidaProps) {
  const [estado, dispatch] = useReducer(
    reducirPartida,
    { juegoDisponible: true, limiteSegundos: configuracion?.limiteSegundos },
    crearEstadoInicial,
  );
  const webView = useRef<WebView<object>>(null);
  const estadoPrevio = useRef(estado);
  const onGameOverRef = useRef(onGameOver);
  const onHudRef = useRef(onHud);
  const onListoRef = useRef(onListo);
  useEffect(() => {
    onGameOverRef.current = onGameOver;
    onHudRef.current = onHud;
    onListoRef.current = onListo;
  });

  const enviar = useCallback((mensaje: MensajeHaciaJuego) => {
    const datos = JSON.stringify(serializarMensajeHaciaJuego(mensaje));
    webView.current?.injectJavaScript(`window.__minijuego&&window.__minijuego.recibir(${datos});true;`);
  }, []);

  // onGameOver: solo en la transición que fija finalScore.
  useEffect(() => {
    const previo = estadoPrevio.current;
    estadoPrevio.current = estado;
    // `cargando` solo pasa a `jugando` con el `listo` del juego, y nunca vuelve a `cargando`.
    if (previo.fase === 'cargando' && estado.fase === 'jugando') onListoRef.current?.();
    if (acabaDeTerminar(previo, estado) && estado.finalScore !== null) {
      onGameOverRef.current(estado.finalScore);
    }
    if (previo.fase === 'jugando' && estado.fase === 'pausa') enviar({ tipo: 'pausa', pausado: true });
    if (previo.fase === 'pausa' && estado.fase === 'jugando') enviar({ tipo: 'pausa', pausado: false });
  }, [estado, enviar]);

  // Si el HTML no avisa de que está listo a tiempo, la carga falla.
  useEffect(() => {
    if (estado.fase !== 'cargando') return;
    const temporizador = setTimeout(() => dispatch({ tipo: 'timeout_carga' }), TIMEOUT_CARGA_MS);
    return () => clearTimeout(temporizador);
  }, [estado.fase]);

  // Cuenta atrás: solo avanza mientras se juega.
  const conLimite = estado.segundosRestantes !== null;
  useEffect(() => {
    if (estado.fase !== 'jugando' || !conLimite) return;
    const intervalo = setInterval(() => dispatch({ tipo: 'tick' }), 1000);
    return () => clearInterval(intervalo);
  }, [estado.fase, conLimite]);

  // La app en segundo plano pausa la partida; se reanuda con «Continuar».
  useEffect(() => {
    const suscripcion = AppState.addEventListener('change', (siguiente) => {
      if (siguiente !== 'active') dispatch({ tipo: 'pausar' });
    });
    return () => suscripcion.remove();
  }, []);

  const alMensaje = useCallback((evento: WebViewMessageEvent) => {
    const mensaje = parsearMensajeDesdeJuego(evento.nativeEvent.data);
    if (!mensaje) return;
    if (mensaje.tipo === 'hud') {
      const { score, lives, level } = mensaje;
      onHudRef.current?.({ score, lives, level });
    }
    dispatch({ tipo: 'mensaje', mensaje });
  }, []);

  // Las sueltas se envían siempre; las pulsaciones, solo mientras se juega.
  const jugando = estado.fase === 'jugando';
  const enviarTecla = useCallback(
    (code: CodigoTecla, pulsada: boolean) => {
      if (pulsada && !jugando) return;
      enviar({ tipo: 'tecla', code, pulsada });
    },
    [jugando, enviar],
  );

  return (
    <View style={styles.contenedor} testID={`minijuego-${meta.id}`}>
      <View style={styles.cabecera}>
        <Text style={styles.tituloCabecera} accessibilityRole="header">
          {meta.titulo}
        </Text>
        <Text style={styles.dato} accessibilityLabel={`Puntos: ${estado.ultimoHud?.score ?? 0}`}>
          {estado.ultimoHud?.score ?? 0} pts
        </Text>
        {estado.segundosRestantes !== null && (
          <Text
            style={styles.dato}
            accessibilityLabel={`Quedan ${estado.segundosRestantes} segundos`}
            testID="minijuego-tiempo"
          >
            {formatearTiempo(estado.segundosRestantes)}
          </Text>
        )}
        <Boton etiqueta="Salir" onPress={onSalir} compacto />
      </View>

      <View style={styles.juego}>
        {/* `WebView<object>`: con el `P = undefined` por defecto, `WebViewProps & undefined`
            es `never` en TypeScript 6 y no admite ninguna prop. */}
        <WebView<object>
          ref={webView}
          source={{ html: JUEGOS_HTML[meta.id] }}
          // El filtro real es onShouldStartLoadWithRequest. Con una lista más corta, una URL que
          // no encajara se abriría fuera de la app.
          originWhitelist={['*']}
          onShouldStartLoadWithRequest={esCargaInicial}
          setSupportMultipleWindows={false}
          allowFileAccess={false}
          javaScriptEnabled
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          onMessage={alMensaje}
          onError={() => dispatch({ tipo: 'error_webview' })}
          onContentProcessDidTerminate={() => dispatch({ tipo: 'error_webview' })}
          onRenderProcessGone={() => dispatch({ tipo: 'error_webview' })}
          style={styles.webView}
          testID="minijuego-webview"
        />

        {estado.fase === 'cargando' && (
          <Capa>
            <ActivityIndicator color={colores.texto} />
            <Text style={styles.texto}>Cargando el juego…</Text>
          </Capa>
        )}
        {estado.fase === 'pausa' && (
          <Capa>
            <Text style={styles.titulo}>En pausa</Text>
            <Boton etiqueta="Continuar" onPress={() => dispatch({ tipo: 'reanudar' })} />
          </Capa>
        )}
        {estado.fase === 'fin' && (
          <Capa>
            <Text style={styles.titulo} accessibilityLiveRegion="polite">
              Partida terminada
            </Text>
            <Text style={styles.texto}>Puntuación: {estado.finalScore}</Text>
          </Capa>
        )}
        {estado.fase === 'error' && (
          <Capa>
            <Text style={styles.titulo} accessibilityRole="alert">
              No se pudo ejecutar el juego
            </Text>
            {estado.errorAntesDeEmpezar && <Boton etiqueta="Reintentar" onPress={onReintentar} />}
            <Boton etiqueta="Salir" onPress={onSalir} />
          </Capa>
        )}
      </View>

      {(estado.fase === 'cargando' || estado.fase === 'jugando' || estado.fase === 'pausa') && (
        <ControlesTactiles controles={meta.controles} onTecla={enviarTecla} deshabilitado={!jugando} />
      )}
    </View>
  );
}

function Capa({ children }: { children: ReactNode }) {
  return <View style={[StyleSheet.absoluteFill, styles.capa, styles.centrado]}>{children}</View>;
}

function Boton({ etiqueta, onPress, compacto }: { etiqueta: string; onPress(): void; compacto?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={etiqueta}
      onPress={onPress}
      style={({ pressed }) => [styles.boton, compacto && styles.botonCompacto, pressed && styles.botonPulsado]}
    >
      <Text style={styles.textoBoton}>{etiqueta}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  contenedor: { flex: 1, backgroundColor: FONDO },
  centrado: { alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  cabecera: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 8 },
  tituloCabecera: { flex: 1, color: colores.texto, fontSize: 18, fontFamily: fuentes.pixel },
  dato: { color: colores.texto, fontSize: 16, fontVariant: ['tabular-nums'] },
  juego: { flex: 1 },
  webView: { flex: 1, backgroundColor: FONDO },
  capa: { backgroundColor: 'rgba(10, 10, 15, 0.85)' },
  titulo: { color: colores.texto, fontSize: 22, fontFamily: fuentes.pixel, textAlign: 'center' },
  texto: { color: colores.texto, fontSize: 16, textAlign: 'center' },
  boton: {
    minHeight: 48,
    minWidth: 120,
    paddingHorizontal: 20,
    borderRadius: 2,
    backgroundColor: colores.superficieAlta,
    alignItems: 'center',
    justifyContent: 'center',
  },
  botonCompacto: { minWidth: 72, paddingHorizontal: 12 },
  botonPulsado: { opacity: 0.7 },
  textoBoton: { color: FONDO, fontSize: 15, fontFamily: fuentes.pixel },
});
