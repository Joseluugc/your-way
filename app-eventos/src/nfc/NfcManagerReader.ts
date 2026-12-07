import { NativeModules, Platform, TurboModuleRegistry } from 'react-native';
import type { NdefRecord, NfcTech, TagEvent } from 'react-native-nfc-manager';
import {
  NfcReadError,
  NfcWriteError,
  type NfcAvailability,
  type NfcReader,
  type NfcTagRead,
  type WristbandWritePlan,
  type WristbandWriteResult,
} from '../domain/nfc/nfcReader';
import { identifyTag, type NfcRawTag } from '../domain/nfc/nfcTag';
import { buscarRegistroPulsera, IDIOMA_REGISTRO_PULSERA } from '../domain/nfc/pulseraNdef';
import {
  grabarPulseraEnSesion,
  type NdefTagStatus,
  type NfcWriteSession,
} from '../domain/nfc/escrituraPulsera';

type NfcLibrary = typeof import('react-native-nfc-manager');

/** Tiempo máximo de una sesión NFC (esperar el tag y, al grabar, `prepare`) (US-02.2). */
export const NFC_READ_TIMEOUT_MS = 30_000;

let libraryPromise: Promise<NfcLibrary | null> | null = null;

/**
 * Misma comprobación que hace la librería al importarse. Sin el módulo nativo (Expo Go,
 * web o sin development build) la librería lanza al evaluarse, y Metro informa del error
 * como fatal antes de que lo capture el `catch` del `import()`: no hay que importarla.
 */
function hasNativeModule(): boolean {
  const global = globalThis as { RN$Bridgeless?: boolean; __turboModuleProxy?: unknown };
  const turboModules = global.RN$Bridgeless === true || global.__turboModuleProxy != null;
  return turboModules
    ? TurboModuleRegistry.get('NfcManager') != null
    : NativeModules.NfcManager != null;
}

/** Carga la librería de forma diferida, solo si el módulo nativo existe. */
function loadLibrary(): Promise<NfcLibrary | null> {
  if (Platform.OS === 'web' || !hasNativeModule()) {
    return Promise.resolve(null);
  }
  libraryPromise ??= import('react-native-nfc-manager').catch((error: unknown) => {
    console.warn('[NFC] Módulo nativo no disponible:', error);
    return null;
  });
  return libraryPromise;
}

function bytesEqual(type: NdefRecord['type'], expected: string): boolean {
  if (typeof type === 'string') {
    return type === expected;
  }
  return String.fromCharCode(...type) === expected;
}

/** Decodifica los registros NDEF de texto y URI; ignora el resto. */
function decodeNdefTexts(library: NfcLibrary, records: NdefRecord[] | undefined): string[] {
  const { Ndef } = library;
  const texts: string[] = [];
  for (const record of records ?? []) {
    if (record.tnf !== Ndef.TNF_WELL_KNOWN) {
      continue;
    }
    try {
      const payload = Uint8Array.from(record.payload);
      if (bytesEqual(record.type, Ndef.RTD_TEXT)) {
        texts.push(Ndef.text.decodePayload(payload));
      } else if (bytesEqual(record.type, Ndef.RTD_URI)) {
        texts.push(Ndef.uri.decodePayload(payload));
      }
    } catch (error) {
      console.warn('[NFC] Registro NDEF ilegible:', error);
    }
  }
  return texts;
}

function toRawTag(library: NfcLibrary, tag: TagEvent): NfcRawTag {
  return {
    id: tag.id ?? null,
    techTypes: tag.techTypes ?? (tag.tech ? [tag.tech] : []),
    ndefTexts: decodeNdefTexts(library, tag.ndefMessage),
  };
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

function toReadError(library: NfcLibrary, error: unknown, timedOut: boolean): NfcReadError {
  if (timedOut || error instanceof library.NfcError.Timeout) {
    return new NfcReadError('TIMEOUT', 'No se ha detectado ningún tag.');
  }
  if (error instanceof library.NfcError.UserCancel) {
    return new NfcReadError('CANCELLED', 'Lectura cancelada.');
  }
  return new NfcReadError('FAILED', `No se ha podido leer el tag: ${errorDetail(error)}`);
}

function toWriteError(library: NfcLibrary, error: unknown, timedOut: boolean): NfcWriteError {
  const { NfcError } = library;
  if (timedOut || error instanceof NfcError.Timeout) {
    return new NfcWriteError('TIMEOUT', 'No se ha detectado ninguna pulsera.');
  }
  if (error instanceof NfcError.UserCancel) {
    return new NfcWriteError('CANCELLED', 'Escritura cancelada.');
  }
  // iOS distingue estos dos casos; Android solo da una `IOException` genérica.
  if (error instanceof NfcError.TagNotWritable) {
    return new NfcWriteError('READ_ONLY', 'La pulsera está protegida contra escritura.');
  }
  if (error instanceof NfcError.TagSizeTooSmall) {
    return new NfcWriteError('NO_SPACE', 'El registro no cabe en la pulsera.');
  }
  return new NfcWriteError('FAILED', `No se ha podido escribir en la pulsera: ${errorDetail(error)}`);
}

/**
 * Tecnologías de la sesión de escritura. En Android, `Ndef` primero: la librería se conecta a
 * la primera que tenga la etiqueta y solo con `Ndef` se puede escribir; si no la tiene, se
 * conecta con `NfcA` y el estado NDEF sale `NOT_SUPPORTED`. En iOS, `NfcA` primero, como en la
 * lectura: abre una sesión MIFARE que da el UID físico y también admite NDEF.
 */
function writeTechnologies(library: NfcLibrary): NfcTech[] {
  const { NfcTech } = library;
  return Platform.OS === 'ios' ? [NfcTech.NfcA, NfcTech.Ndef] : [NfcTech.Ndef, NfcTech.NfcA];
}

/** Errores que indican que la sesión o la etiqueta se han perdido, no que falte NDEF. */
function isSessionLost(library: NfcLibrary, error: unknown): boolean {
  const { NfcError } = library;
  return (
    error instanceof NfcError.UserCancel ||
    error instanceof NfcError.Timeout ||
    error instanceof NfcError.TagConnectionLost ||
    error instanceof NfcError.SessionInvalidated
  );
}

function createWriteSession(library: NfcLibrary, tag: TagEvent): NfcWriteSession {
  const { default: manager, Ndef, NdefStatus } = library;
  return {
    tagId: tag.id ?? null,

    async ndefStatus(): Promise<NdefTagStatus> {
      let result: { status: number; capacity: number };
      try {
        result = await manager.ndefHandler.getNdefStatus();
      } catch (error) {
        // iOS lanza «No ndef available» si la etiqueta no implementa NDEF.
        if (isSessionLost(library, error)) throw error;
        return { kind: 'NOT_SUPPORTED' };
      }
      switch (result.status) {
        case NdefStatus.ReadWrite:
          return { kind: 'READ_WRITE', capacity: result.capacity };
        case NdefStatus.ReadOnly:
          return { kind: 'READ_ONLY' };
        default:
          return { kind: 'NOT_SUPPORTED' };
      }
    },

    async writeText(text: string): Promise<void> {
      const bytes = Ndef.encodeMessage([Ndef.textRecord(text, IDIOMA_REGISTRO_PULSERA)]);
      await manager.ndefHandler.writeNdefMessage(bytes);
    },

    async readTexts(): Promise<string[]> {
      const message = await manager.ndefHandler.getNdefMessage();
      return decodeNdefTexts(library, message?.ndefMessage);
    },
  };
}

/** Adaptador real de `NfcReader` sobre `react-native-nfc-manager` (instalado en TASK-06). */
export function createNfcManagerReader(): NfcReader {
  let started = false;
  /** Hay una sesión abierta (lectura o escritura): solo puede haber una a la vez. */
  let busy = false;
  let cancelledByUser = false;

  async function ensureStarted(library: NfcLibrary): Promise<void> {
    if (!started) {
      await library.default.start();
      started = true;
    }
  }

  /**
   * Abre una sesión con `technologies`, espera el tag, ejecuta `work` y cierra la sesión pase
   * lo que pase. Si vence `NFC_READ_TIMEOUT_MS`, cierra la sesión y `timedOut()` da `true`.
   */
  async function withSession<R>(
    library: NfcLibrary,
    technologies: NfcTech[],
    alertMessage: string,
    work: (tag: TagEvent) => Promise<R>,
    /** Lo que devuelve es lo que se lanza. */
    mapError: (error: unknown, timedOut: boolean) => unknown,
    busyError: () => Error,
  ): Promise<R> {
    if (busy) {
      throw busyError();
    }
    busy = true;
    cancelledByUser = false;
    let timedOut = false;
    const manager = library.default;
    const timer = setTimeout(() => {
      timedOut = true;
      void manager.cancelTechnologyRequest();
    }, NFC_READ_TIMEOUT_MS);

    try {
      await ensureStarted(library);
      await manager.requestTechnology(technologies, { alertMessage });
      const tag = await manager.getTag();
      if (!tag) {
        throw new Error('El tag se retiró antes de leerlo.');
      }
      return await work(tag);
    } catch (error) {
      throw mapError(error, timedOut);
    } finally {
      clearTimeout(timer);
      await manager.cancelTechnologyRequest().catch(() => undefined);
      busy = false;
    }
  }

  return {
    kind: 'REAL',

    async getAvailability(): Promise<NfcAvailability> {
      const library = await loadLibrary();
      if (!library) {
        return 'UNSUPPORTED';
      }
      try {
        if (!(await library.default.isSupported())) {
          return 'UNSUPPORTED';
        }
        await ensureStarted(library);
        return (await library.default.isEnabled()) ? 'READY' : 'DISABLED';
      } catch (error) {
        console.warn('[NFC] No se ha podido comprobar el lector:', error);
        return 'UNSUPPORTED';
      }
    },

    async readTag(): Promise<NfcTagRead> {
      const library = await loadLibrary();
      if (!library) {
        throw new NfcReadError('UNSUPPORTED', 'Este dispositivo no puede leer NFC.');
      }
      return withSession(
        library,
        // NfcA primero: en iOS se traduce a MIFARE y da acceso al UID físico.
        [library.NfcTech.NfcA, library.NfcTech.Ndef],
        'Acerca la pulsera o el punto NFC a la parte superior del móvil.',
        async (tag) => {
          if (Platform.OS === 'ios') {
            await library.default.setAlertMessageIOS('Tag leído');
          }
          const raw = toRawTag(library, tag);
          const identity = identifyTag(raw);
          if (!identity) {
            throw new NfcReadError(
              'UNREADABLE',
              'La etiqueta no tiene un UID válido ni un registro de Your Way.',
            );
          }
          return {
            uid: identity.uid,
            source: identity.source,
            techTypes: raw.techTypes,
            ndefTexts: raw.ndefTexts,
            pulsera: buscarRegistroPulsera(raw.ndefTexts),
          };
        },
        (error, timedOut) => {
          if (error instanceof NfcReadError) return error;
          if (cancelledByUser) return new NfcReadError('CANCELLED', 'Lectura cancelada.');
          return toReadError(library, error, timedOut);
        },
        () => new NfcReadError('FAILED', 'Ya hay una lectura en curso.'),
      );
    },

    async writeWristband<T>(
      prepare: (uid: string) => Promise<WristbandWritePlan<T>>,
    ): Promise<WristbandWriteResult<T>> {
      const library = await loadLibrary();
      if (!library) {
        throw new NfcWriteError('UNSUPPORTED', 'Este dispositivo no puede escribir NFC.');
      }
      // Un error de `prepare` (p. ej. de la RPC) se propaga tal cual, sin convertirlo.
      let prepareFailure: { error: unknown } | null = null;
      const guardedPrepare = async (uid: string): Promise<WristbandWritePlan<T>> => {
        try {
          return await prepare(uid);
        } catch (error) {
          prepareFailure = { error };
          throw error;
        }
      };

      return withSession(
        library,
        writeTechnologies(library),
        'Acerca tu pulsera a la parte superior del móvil y no la retires.',
        async (tag) => {
          const result = await grabarPulseraEnSesion(createWriteSession(library, tag), guardedPrepare);
          if (Platform.OS === 'ios') {
            await library.default.setAlertMessageIOS(result.written ? 'Pulsera grabada' : 'Pulsera leída');
          }
          return result;
        },
        (error, timedOut) => {
          if (cancelledByUser) return new NfcWriteError('CANCELLED', 'Escritura cancelada.');
          if (timedOut) return toWriteError(library, error, true);
          if (prepareFailure && prepareFailure.error === error) return error;
          if (error instanceof NfcWriteError) return error;
          return toWriteError(library, error, false);
        },
        () => new NfcWriteError('FAILED', 'Ya hay una lectura en curso.'),
      );
    },

    async cancel(): Promise<void> {
      const library = await loadLibrary();
      if (!library || !busy) {
        return;
      }
      cancelledByUser = true;
      await library.default.cancelTechnologyRequest().catch(() => undefined);
    },

    async openSettings(): Promise<void> {
      const library = await loadLibrary();
      if (library && Platform.OS === 'android') {
        await library.default.goToNfcSetting();
      }
    },
  };
}
