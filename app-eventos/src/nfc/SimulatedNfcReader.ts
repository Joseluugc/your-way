import {
  NfcReadError,
  type NfcAvailability,
  type NfcReader,
  type NfcTagRead,
} from '../domain/nfc/nfcReader.ts';
import { normalizeTagUid } from '../domain/nfc/nfcTag.ts';

/**
 * Adaptador simulado de `NfcReader` (TASK-21): sustituye al hardware en Expo Go, web y
 * emuladores. `readTag()` queda a la espera hasta que la interfaz elige una etiqueta de
 * `nfc_tags` con `choose(uid)` (lo hace `SimulatedNfcPicker`) o cancela.
 *
 * TypeScript puro, sin React Native: se prueba con `npm run test:domain`.
 */
export interface SimulatedNfcReader extends NfcReader {
  readonly kind: 'SIMULATED';
  /** `true` mientras hay una lectura esperando a que se elija una etiqueta. */
  isWaiting(): boolean;
  /** Avisa cada vez que empieza o termina una lectura. Devuelve la función para darse de baja. */
  subscribe(listener: () => void): () => void;
  /** Completa la lectura en curso con el uid elegido. Sin lectura en curso, no hace nada. */
  choose(uid: string): void;
}

interface PendingRead {
  resolve: (read: NfcTagRead) => void;
  reject: (error: NfcReadError) => void;
}

export function createSimulatedNfcReader(): SimulatedNfcReader {
  let pending: PendingRead | null = null;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };

  /** Cierra la lectura en curso antes de avisar, para que `isWaiting()` ya sea `false`. */
  const settle = (finish: (read: PendingRead) => void) => {
    const current = pending;
    if (!current) return;
    pending = null;
    finish(current);
    notify();
  };

  return {
    kind: 'SIMULATED',

    async getAvailability(): Promise<NfcAvailability> {
      return 'READY';
    },

    readTag(): Promise<NfcTagRead> {
      if (pending) {
        return Promise.reject(new NfcReadError('FAILED', 'Ya hay una lectura en curso.'));
      }
      const read = new Promise<NfcTagRead>((resolve, reject) => {
        pending = { resolve, reject };
      });
      notify();
      return read;
    },

    choose(uid: string): void {
      const normalized = normalizeTagUid(uid);
      settle((current) => {
        if (normalized) {
          current.resolve({ uid: normalized, source: 'SIMULATED', techTypes: [], ndefTexts: [] });
        } else {
          current.reject(new NfcReadError('UNREADABLE', `UID simulado no válido: ${uid}`));
        }
      });
    },

    async cancel(): Promise<void> {
      settle((current) => current.reject(new NfcReadError('CANCELLED', 'Lectura cancelada.')));
    },

    async openSettings(): Promise<void> {},

    isWaiting: () => pending !== null,

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
