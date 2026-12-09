import type { Ref } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

/** Lo que `MinijuegoReto` puede pedir al lienzo del juego. */
export interface LienzoMinijuegoHandle {
  /** Envía al juego un mensaje ya serializado (`serializarMensajeHaciaJuego`). */
  enviar(texto: string): void;
}

export interface LienzoMinijuegoProps {
  ref?: Ref<LienzoMinijuegoHandle>;
  /** HTML completo del juego (`JUEGOS_HTML`), incluido en la app. */
  html: string;
  /** Mensaje del juego sin interpretar (`parsearMensajeDesdeJuego`). */
  onMensaje(texto: string): void;
  /** El juego no se pudo ejecutar o su proceso terminó. */
  onError(): void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}
