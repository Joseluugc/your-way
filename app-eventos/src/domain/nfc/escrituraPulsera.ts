/**
 * Flujo de grabación de la pulsera dentro de una sesión NFC ya abierta (Spec 15).
 * TypeScript puro: no depende de React Native ni de Expo.
 *
 * Los adaptadores (`NfcManagerReader`, `SimulatedNfcReader`) abren la sesión, la exponen como
 * `NfcWriteSession` y delegan aquí el orden de los pasos y los errores, para que el mismo
 * flujo se pruebe con Node y una sesión falsa.
 */

import {
  NfcWriteError,
  type WristbandWritePlan,
  type WristbandWriteResult,
} from './nfcReader.ts';
import { normalizeTagUid } from './nfcTag.ts';
import {
  BYTES_MENSAJE_PULSERA,
  codificarRegistroPulsera,
  contieneRegistroPulsera,
} from './pulseraNdef.ts';

/** Estado NDEF de la etiqueta conectada. `capacity` es el tamaño máximo del mensaje NDEF. */
export type NdefTagStatus =
  | { kind: 'NOT_SUPPORTED' }
  | { kind: 'READ_ONLY' }
  | { kind: 'READ_WRITE'; capacity: number };

/** Sesión NFC abierta sobre una etiqueta. Los métodos lanzan `NfcWriteError` o errores nativos. */
export interface NfcWriteSession {
  /** UID de hardware tal y como lo da la plataforma, o `null` si no lo da. */
  readonly tagId: string | null;
  ndefStatus(): Promise<NdefTagStatus>;
  /** Sustituye el mensaje NDEF por un único registro de texto en el idioma `es`. */
  writeText(text: string): Promise<void>;
  /** Relee de la etiqueta los textos NDEF (no una copia en caché). */
  readTexts(): Promise<string[]>;
}

/**
 * Pasos, en este orden:
 * 1. Sin UID de hardware válido → `UNREADABLE` (no se llama a `prepare`).
 * 2. Sin NDEF → `NOT_WRITABLE`; protegida → `READ_ONLY`; sin sitio → `NO_SPACE`. Se comprueba
 *    antes de `prepare` para no vincular en el servidor una pulsera que no se puede grabar.
 * 3. `prepare(uid)`: si decide no escribir, termina sin tocar la etiqueta.
 * 4. Escribe el registro y lo relee: si no está → `UNKNOWN_RECORD`.
 */
export async function grabarPulseraEnSesion<T>(
  session: NfcWriteSession,
  prepare: (uid: string) => Promise<WristbandWritePlan<T>>,
): Promise<WristbandWriteResult<T>> {
  const uid = normalizeTagUid(session.tagId);
  if (!uid) {
    throw new NfcWriteError('UNREADABLE', 'La etiqueta no tiene un UID válido.');
  }

  const status = await session.ndefStatus();
  if (status.kind === 'NOT_SUPPORTED') {
    throw new NfcWriteError('NOT_WRITABLE', 'Esta etiqueta no admite el registro de Your Way.');
  }
  if (status.kind === 'READ_ONLY') {
    throw new NfcWriteError('READ_ONLY', 'La pulsera está protegida contra escritura.');
  }
  if (status.capacity < BYTES_MENSAJE_PULSERA) {
    throw new NfcWriteError(
      'NO_SPACE',
      `La pulsera tiene ${status.capacity} bytes y el registro necesita ${BYTES_MENSAJE_PULSERA}.`,
    );
  }

  const plan = await prepare(uid);
  if (!plan.write) {
    return { uid, written: false, value: plan.value };
  }

  await session.writeText(codificarRegistroPulsera(plan.record));
  if (!contieneRegistroPulsera(await session.readTexts(), plan.record)) {
    throw new NfcWriteError('UNKNOWN_RECORD', 'Al releer la pulsera no aparece el registro escrito.');
  }
  return { uid, written: true, value: plan.value };
}
