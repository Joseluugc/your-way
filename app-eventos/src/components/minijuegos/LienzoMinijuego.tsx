import { useImperativeHandle, useRef } from 'react';
import { WebView, type WebViewNavigation } from 'react-native-webview';
import type { LienzoMinijuegoProps } from './LienzoMinijuego.tipos';

export type { LienzoMinijuegoHandle } from './LienzoMinijuego.tipos';

/** Solo se permite la carga inicial del HTML incluido: nunca se navega a otra URL. */
function esCargaInicial(peticion: WebViewNavigation): boolean {
  return peticion.url === 'about:blank' || peticion.url.startsWith('data:');
}

/**
 * Lienzo del minijuego en iOS y Android (Spec 13b): una WebView con el HTML del juego. En web se
 * usa `LienzoMinijuego.web.tsx` (iframe), porque `react-native-webview` no funciona allí.
 */
export default function LienzoMinijuego({ ref, html, onMensaje, onError, style, testID }: LienzoMinijuegoProps) {
  const webView = useRef<WebView<object>>(null);
  useImperativeHandle(
    ref,
    () => ({
      enviar(texto) {
        webView.current?.injectJavaScript(
          `window.__minijuego&&window.__minijuego.recibir(${JSON.stringify(texto)});true;`,
        );
      },
    }),
    [],
  );

  return (
    // `WebView<object>`: con el `P = undefined` por defecto, `WebViewProps & undefined` es `never`
    // en TypeScript 6 y no admite ninguna prop.
    <WebView<object>
      ref={webView}
      source={{ html }}
      // El filtro real es onShouldStartLoadWithRequest. Con una lista más corta, una URL que no
      // encajara se abriría fuera de la app.
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={esCargaInicial}
      setSupportMultipleWindows={false}
      allowFileAccess={false}
      javaScriptEnabled
      scrollEnabled={false}
      bounces={false}
      overScrollMode="never"
      onMessage={(evento) => onMensaje(evento.nativeEvent.data)}
      onError={onError}
      onContentProcessDidTerminate={onError}
      onRenderProcessGone={onError}
      style={style}
      testID={testID}
    />
  );
}
