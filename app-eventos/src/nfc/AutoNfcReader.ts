import type {
  NfcAvailability,
  NfcReader,
  NfcReaderKind,
  NfcTagRead,
  WristbandWritePlan,
  WristbandWriteResult,
} from '../domain/nfc/nfcReader.ts';

/**
 * `NfcReader` que decide en la primera llamada qué adaptador usar (TASK-21):
 * - el real, si el dispositivo tiene NFC (aunque esté desactivado: así se ofrece activarlo);
 * - el simulado, si no lo tiene (Expo Go, web, emulador) y se permite simular.
 *
 * Las pantallas usan siempre este lector y no esperan a que se elija el adaptador: cada
 * método espera la elección. TypeScript puro, sin React Native.
 */
export interface AutoNfcReader extends NfcReader {
  /** Adaptador elegido (espera la elección si todavía no se ha hecho). */
  resolveKind(): Promise<NfcReaderKind>;
  /** Solo desarrollo: fuerza el simulado aunque haya hardware. Cancela la operación en curso. */
  setForceSimulated(force: boolean): Promise<void>;
}

export interface AutoNfcReaderOptions {
  real: NfcReader;
  simulated: NfcReader;
  /** Si es `false` (producción), nunca se usa el simulado. */
  allowSimulation: boolean;
}

export function createAutoNfcReader({
  real,
  simulated,
  allowSimulation,
}: AutoNfcReaderOptions): AutoNfcReader {
  let forceSimulated = false;
  let chosen: Promise<NfcReader> | null = null;
  let current: NfcReader | null = null;

  const choose = (): Promise<NfcReader> => {
    chosen ??= (async () => {
      if (!allowSimulation) return real;
      if (forceSimulated) return simulated;
      const availability = await real.getAvailability();
      return availability === 'UNSUPPORTED' ? simulated : real;
    })().then((reader) => {
      current = reader;
      return reader;
    });
    return chosen;
  };

  return {
    get kind(): NfcReaderKind {
      return current?.kind ?? 'REAL';
    },
    getAvailability: async (): Promise<NfcAvailability> => (await choose()).getAvailability(),
    readTag: async (): Promise<NfcTagRead> => (await choose()).readTag(),
    async writeWristband<T>(
      prepare: (uid: string) => Promise<WristbandWritePlan<T>>,
    ): Promise<WristbandWriteResult<T>> {
      return (await choose()).writeWristband(prepare);
    },
    cancel: async () => (await choose()).cancel(),
    openSettings: async () => (await choose()).openSettings(),
    resolveKind: async () => (await choose()).kind,

    async setForceSimulated(force: boolean): Promise<void> {
      if (!allowSimulation || force === forceSimulated) return;
      await current?.cancel();
      forceSimulated = force;
      chosen = null;
      current = null;
    },
  };
}
