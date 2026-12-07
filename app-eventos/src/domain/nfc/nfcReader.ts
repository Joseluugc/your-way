/**
 * Interfaz NFC de la app: lectura (Spec 02, US-02.1 y US-02.2; TASK-21) y escritura del
 * registro de la pulsera personal (Spec 15).
 * TypeScript puro: no depende de React Native ni de Expo.
 *
 * El escáner de sellos, el control de puertas y los leads leen etiquetas siempre a través de
 * `NfcReader`, sin saber si detrás hay hardware real (`react-native-nfc-manager`) o el
 * adaptador simulado (Expo Go, web, emulador).
 */

import type { InterpretacionRegistroPulsera, RegistroPulsera } from './pulseraNdef.ts';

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
  /** Textos NDEF decodificados (en el simulador, los de la etiqueta elegida). */
  ndefTexts: string[];
  /**
   * Registro de pulsera de Your Way (`yourway:p1:<user_id>:<evento_id>`) encontrado en
   * `ndefTexts`, o el motivo por el que no lo hay. Nunca sustituye al `uid`.
   */
  pulsera: InterpretacionRegistroPulsera;
}

export type NfcWriteFailureReason =
  | 'CANCELLED'
  | 'TIMEOUT'
  | 'UNSUPPORTED'
  /** La etiqueta no da un UID de hardware válido: no se puede vincular. */
  | 'UNREADABLE'
  /** La etiqueta no admite NDEF (p. ej. sin formatear o de una tecnología no compatible). */
  | 'NOT_WRITABLE'
  /** La etiqueta está protegida contra escritura. */
  | 'READ_ONLY'
  /** El registro no cabe en la memoria NDEF de la etiqueta. */
  | 'NO_SPACE'
  /** Tras escribir, al releer no aparece el registro esperado. */
  | 'UNKNOWN_RECORD'
  | 'FAILED';

/** Error de escritura sin tipos de la librería nativa. */
export class NfcWriteError extends Error {
  readonly reason: NfcWriteFailureReason;

  constructor(reason: NfcWriteFailureReason, message: string) {
    super(message);
    this.name = 'NfcWriteError';
    this.reason = reason;
  }
}

/**
 * Qué hacer con la pulsera una vez leído su UID: escribir el registro o no tocarla (p. ej. el
 * servidor la rechaza). `value` vuelve tal cual en el resultado.
 */
export type WristbandWritePlan<T> =
  | { write: true; record: RegistroPulsera; value: T }
  | { write: false; value: T };

export interface WristbandWriteResult<T> {
  /** UID de hardware normalizado. */
  uid: string;
  /** `true` si se escribió el registro y la relectura lo confirmó. */
  written: boolean;
  value: T;
}

/** Lector NFC. Lo implementan `NfcManagerReader` (real), `SimulatedNfcReader` y `AutoNfcReader`. */
export interface NfcReader {
  readonly kind: NfcReaderKind;
  getAvailability(): Promise<NfcAvailability>;
  /**
   * Espera una etiqueta y devuelve su uid normalizado. Solo hay una lectura a la vez.
   * Rechaza siempre con `NfcReadError`.
   */
  readTag(): Promise<NfcTagRead>;
  /**
   * Graba el registro de la pulsera en una sola sesión NFC (`grabarPulseraEnSesion`): lee el
   * UID de hardware, comprueba que la etiqueta admite el registro, llama a `prepare(uid)`,
   * escribe el registro (sobrescribe el mensaje NDEF entero) y lo relee para comprobarlo.
   * Comparte la regla de «una operación a la vez» con `readTag`.
   *
   * Rechaza con `NfcWriteError`, salvo si `prepare` lanza: entonces se cierra la sesión sin
   * escribir y se propaga ese mismo error.
   */
  writeWristband<T>(prepare: (uid: string) => Promise<WristbandWritePlan<T>>): Promise<WristbandWriteResult<T>>;
  /**
   * Cancela la lectura o escritura en curso, si la hay; su promesa rechaza con `CANCELLED`.
   */
  cancel(): Promise<void>;
  /** Abre los ajustes de NFC del sistema (solo Android; en el resto no hace nada). */
  openSettings(): Promise<void>;
}
