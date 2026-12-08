import { useEffect, useImperativeHandle, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import type { LienzoMinijuegoProps } from './LienzoMinijuego.tipos';

export type { LienzoMinijuegoHandle } from './LienzoMinijuego.tipos';

/**
 * Puente del iframe: el runtime del juego habla con `window.ReactNativeWebView.postMessage`, que
 * aquí reenvía al padre. Así el HTML generado no cambia.
 */
const PUENTE =
  '<script>window.ReactNativeWebView={postMessage:function(d){parent.postMessage({minijuego:d},"*");}};</script>';

function conPuente(html: string): string {
  return html.includes('<head>') ? html.replace('<head>', `<head>${PUENTE}`) : `${PUENTE}${html}`;
}

/**
 * Lienzo del minijuego en web (Spec 13b): un iframe con el HTML del juego (`srcDoc`), sin red.
 * El teclado del ordenador también llega al juego cuando el iframe tiene el foco.
 */
export default function LienzoMinijuego({ ref, html, onMensaje, onError, style, testID }: LienzoMinijuegoProps) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const onMensajeRef = useRef(onMensaje);
  useEffect(() => {
    onMensajeRef.current = onMensaje;
  });

  useImperativeHandle(
    ref,
    () => ({
      enviar(texto) {
        try {
          const ventana = iframe.current?.contentWindow as
            | (Window & { __minijuego?: { recibir(datos: string): void } })
            | null
            | undefined;
          ventana?.__minijuego?.recibir(texto);
        } catch (error) {
          console.warn('[Minijuego] No se pudo enviar el mensaje al juego.', error);
        }
      },
    }),
    [],
  );

  // Solo se aceptan los mensajes de este iframe.
  useEffect(() => {
    const alMensaje = (evento: MessageEvent) => {
      if (evento.source !== iframe.current?.contentWindow) return;
      const datos: unknown = evento.data;
      if (typeof datos === 'object' && datos !== null && 'minijuego' in datos) {
        const texto = (datos as { minijuego: unknown }).minijuego;
        if (typeof texto === 'string') onMensajeRef.current(texto);
      }
    };
    window.addEventListener('message', alMensaje);
    return () => window.removeEventListener('message', alMensaje);
  }, []);

  return (
    <View style={[styles.contenedor, style]} testID={testID}>
      <iframe
        ref={iframe}
        title="Minijuego"
        srcDoc={conPuente(html)}
        sandbox="allow-scripts allow-same-origin"
        onError={onError}
        onLoad={() => iframe.current?.focus()}
        style={{ border: 0, width: '100%', height: '100%', display: 'block' }}
      />
    </View>
  );
}

const styles = StyleSheet.create({ contenedor: { flex: 1 } });
