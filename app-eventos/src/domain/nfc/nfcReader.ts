/**
 * Interfaz de lectura NFC (Spec 02, US-02.1 y US-02.2; TASK-21).
 * TypeScript puro: no depende de React Native ni de Expo.
 *
 * El escáner de sellos, el control de puertas y los leads leen etiquetas siempre a través de
 * `NfcReader`, sin saber si detrás hay hardware real (`react-native-nfc-manager`) o el
 * adaptador simulado (Expo Go, web, emulador).
 */

/** Estado del lector del dispositivo. */
export type NfcAvailability = 'UNSUPPORTED' | 'DISABLED' | 'READY';

/** Qué adaptador hay detrás de la interfaz. */
export type NfcReaderKind = 'REAL' | 'SIMULATED';

export type NfcReadFailureReason =
  | 'CANCELLED'
  | 'TIMEOUT'
  | 'UNSUPPORTED'
  /** Se detectó una etiqueta, pero sin UID válido ni registro NDEF de Your Way. */
  | 'UNREADABLE'
  | 'FAILED';

/** Error de lectura sin tipos de la librería nativa. */
export class NfcReadError extends Error {
  readonly reason: NfcReadFailureReason;

  constructor(reason: NfcReadFailureReason, message: string) {
    super(message);
    this.name = 'NfcReadError';
    this.reason = reason;
  }
}

/** De dónde sale el uid: UID físico, registro NDEF de Your Way o el simulador. */
export type NfcUidSource = 'HARDWARE' | 'NDEF' | 'SIMULATED';

/** Resultado de leer una etiqueta. */
export interface NfcTagRead {
  /** UID normalizado: hexadecimal en mayúsculas, sin separadores (ver `normalizeTagUid`). */
  uid: string;
  source: NfcUidSource;
  /** Diagnóstico: tecnologías que anunció la etiqueta (vacío en el simulador). */
  techTypes: string[];
  /** Diagnóstico: textos NDEF decodificados (vacío en el simulador). */
  ndefTexts: string[];
}

/** Lector NFC. Lo implementan `NfcManagerReader` (real) y `SimulatedNfcReader`. */
export interface NfcReader {
  readonly kind: NfcReaderKind;
  getAvailability(): Promise<NfcAvailability>;
  /**
   * Espera una etiqueta y devuelve su uid normalizado. Solo hay una lectura a la vez.
   * Rechaza siempre con `NfcReadError`.
   */
  readTag(): Promise<NfcTagRead>;
  /** Cancela la lectura en curso, si la hay; la promesa de `readTag` rechaza con `CANCELLED`. */
  cancel(): Promise<void>;
  /** Abre los ajustes de NFC del sistema (solo Android; en el resto no hace nada). */
  openSettings(): Promise<void>;
}
