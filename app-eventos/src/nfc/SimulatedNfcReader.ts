import {
  NfcReadError,
  NfcWriteError,
  type NfcAvailability,
  type NfcReader,
  type NfcTagRead,
  type WristbandWritePlan,
  type WristbandWriteResult,
} from '../domain/nfc/nfcReader.ts';
import { normalizeTagUid } from '../domain/nfc/nfcTag.ts';
import { buscarRegistroPulsera } from '../domain/nfc/pulseraNdef.ts';
import { grabarPulseraEnSesion, type NfcWriteSession } from '../domain/nfc/escrituraPulsera.ts';

/** Capacidad NDEF de una NTAG213, la pulsera de referencia de la Spec 15. */
export const SIMULATED_NDEF_CAPACITY = 137;

/**
 * Adaptador simulado de `NfcReader` (TASK-21, Spec 15): sustituye al hardware en Expo Go, web
 * y emuladores. `readTag()` y `writeWristband()` quedan a la espera hasta que la interfaz elige
 * una etiqueta con `choose(uid)` o `chooseNewWristband()` (lo hace `SimulatedNfcPicker`) o
 * cancela.
 *
 * Guarda en memoria lo que se graba en cada UID: una lectura posterior de ese UID devuelve el
 * registro escrito, como pasaría con una pulsera real. La memoria se pierde al cerrar la app.
 *
 * TypeScript puro, sin React Native: se prueba con `npm run test:domain`.
 */
export interface SimulatedNfcReader extends NfcReader {
  readonly kind: 'SIMULATED';
  /** `true` mientras hay una lectura o escritura esperando a que se elija una etiqueta. */
  isWaiting(): boolean;
  /** Qué espera la operación en curso, para que el selector muestre las opciones adecuadas. */
  waitingMode(): SimulatedWaitMode | null;
  /** Avisa cada vez que empieza o termina una espera. Devuelve la función para darse de baja. */
  subscribe(listener: () => void): () => void;
  /**
   * Completa la espera con la etiqueta elegida. `ndefTexts` son sus textos NDEF si no se ha
   * grabado nada en ella durante la sesión. Sin espera en curso, no hace nada.
   */
  choose(uid: string, ndefTexts?: readonly string[]): void;
  /**
   * Completa la espera con una etiqueta virgen de UID aleatorio: una pulsera nueva al grabar o una
   * pegatina nueva al leer (Spec 16).
   */
  chooseNewWristband(): void;
}

export type SimulatedWaitMode = 'READ' | 'WRITE';

export interface SimulatedNfcReaderOptions {
  /** UID para `chooseNewWristband`. Por defecto, 7 bytes aleatorios que empiezan por `04` (NXP). */
  newUid?: () => string;
}

interface Choice {
  uid: string;
  ndefTexts: readonly string[];
}

interface PendingWait {
  mode: SimulatedWaitMode;
  resolve: (choice: Choice) => void;
  reject: (reason: 'CANCELLED') => void;
}

function randomNxpUid(): string {
  let uid = '04';
  for (let byte = 0; byte < 6; byte += 1) {
    uid += Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, '0');
  }
  return uid.toUpperCase();
}

export function createSimulatedNfcReader(options: SimulatedNfcReaderOptions = {}): SimulatedNfcReader {
  const newUid = options.newUid ?? randomNxpUid;
  /** Textos NDEF grabados durante la sesión, por UID normalizado. */
  const written = new Map<string, string[]>();
  let pending: PendingWait | null = null;
  /** Hay una operación en marcha (esperando etiqueta o, al escribir, en `prepare`). */
  let busy = false;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };

  /** Cierra la espera en curso antes de avisar, para que `isWaiting()` ya sea `false`. */
  const settle = (finish: (wait: PendingWait) => void) => {
    const current = pending;
    if (!current) return;
    pending = null;
    finish(current);
    notify();
  };

  const waitForTag = (mode: SimulatedWaitMode): Promise<Choice> => {
    const choice = new Promise<Choice>((resolve, reject) => {
      pending = { mode, resolve, reject };
    });
    notify();
    return choice;
  };

  const textsOf = (uid: string | null, fallback: readonly string[]): string[] =>
    (uid ? written.get(uid) : undefined) ?? [...fallback];

  return {
    kind: 'SIMULATED',

    async getAvailability(): Promise<NfcAvailability> {
      return 'READY';
    },

    async readTag(): Promise<NfcTagRead> {
      if (busy) {
        throw new NfcReadError('FAILED', 'Ya hay una lectura en curso.');
      }
      busy = true;
      try {
        const choice = await waitForTag('READ').catch(() => {
          throw new NfcReadError('CANCELLED', 'Lectura cancelada.');
        });
        const uid = normalizeTagUid(choice.uid);
        if (!uid) {
          throw new NfcReadError('UNREADABLE', `UID simulado no válido: ${choice.uid}`);
        }
        const ndefTexts = textsOf(uid, choice.ndefTexts);
        return {
          uid,
          source: 'SIMULATED',
          techTypes: [],
          ndefTexts,
          pulsera: buscarRegistroPulsera(ndefTexts),
        };
      } finally {
        busy = false;
      }
    },

    async writeWristband<T>(
      prepare: (uid: string) => Promise<WristbandWritePlan<T>>,
    ): Promise<WristbandWriteResult<T>> {
      if (busy) {
        throw new NfcWriteError('FAILED', 'Ya hay una lectura en curso.');
      }
      busy = true;
      try {
        const choice = await waitForTag('WRITE').catch(() => {
          throw new NfcWriteError('CANCELLED', 'Escritura cancelada.');
        });
        const uid = normalizeTagUid(choice.uid);
        const session: NfcWriteSession = {
          tagId: choice.uid,
          ndefStatus: async () => ({ kind: 'READ_WRITE', capacity: SIMULATED_NDEF_CAPACITY }),
          writeText: async (text) => {
            if (uid) written.set(uid, [text]);
          },
          readTexts: async () => textsOf(uid, choice.ndefTexts),
        };
        return await grabarPulseraEnSesion(session, prepare);
      } finally {
        busy = false;
      }
    },

    choose(uid: string, ndefTexts: readonly string[] = []): void {
      settle((wait) => wait.resolve({ uid, ndefTexts }));
    },

    chooseNewWristband(): void {
      settle((wait) => wait.resolve({ uid: newUid(), ndefTexts: [] }));
    },

    async cancel(): Promise<void> {
      settle((wait) => wait.reject('CANCELLED'));
    },

    async openSettings(): Promise<void> {},

    isWaiting: () => pending !== null,

    waitingMode: () => pending?.mode ?? null,

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
