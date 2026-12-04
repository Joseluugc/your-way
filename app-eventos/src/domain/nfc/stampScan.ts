/**
 * Escáner de sellos (TASK-22). Lógica pura: lee una etiqueta con `NfcReader`, la resuelve
 * contra `nfc_tags` y, si es el punto NFC de un estand, pide el sello. No depende de React
 * Native ni de Expo, y solo usa la base local: funciona en modo avión.
 */
import type { StampedStand, StampStandInput, StampStandResult } from '../gamification/stamp.ts';
import type { HapticPattern } from './nfcFeedback.ts';
import { NfcReadError, type NfcReader, type NfcReadFailureReason } from './nfcReader.ts';
import { resolveTagUid, type NfcTagLookupPort } from './nfcTag.ts';

/** Puerto para sellar un estand. Lo implementa `StampRepository`. */
export interface StampWriterPort {
  stampStand(input: StampStandInput): Promise<StampStandResult>;
}

export interface StampScanDependencies {
  reader: NfcReader;
  tags: NfcTagLookupPort;
  stamps: StampWriterPort;
}

/** Quién escanea: el asistente y su evento activo. */
export interface StampScanPlayer {
  userId: string;
  eventoId: string;
}

export type StampScanResult =
  /** Sello nuevo guardado, con los puntos ganados. */
  | { kind: 'NEW_STAMP'; stand: StampedStand; xp: number }
  /** Ya tenía el sello: no se escribe nada. */
  | { kind: 'ALREADY_STAMPED'; stand: StampedStand }
  /** Es una pulsera o el control de una puerta, no un estand. */
  | { kind: 'NOT_A_STAND'; tagType: 'USER_WRISTBAND' | 'ZONE_CHECKPOINT' }
  /** La etiqueta no está en `nfc_tags` (o su uid no es válido). */
  | { kind: 'UNKNOWN_TAG' }
  /** El estand de la etiqueta no está en el móvil, se retiró o es de otro evento. */
  | { kind: 'STAND_UNAVAILABLE' }
  | { kind: 'CANCELLED' }
  | { kind: 'READ_FAILED'; reason: NfcReadFailureReason };

/** Lee una etiqueta y, si es un estand, lo sella para el asistente. */
export async function processStampScan(
  deps: StampScanDependencies,
  player: StampScanPlayer,
): Promise<StampScanResult> {
  let uid: string;
  try {
    uid = (await deps.reader.readTag()).uid;
  } catch (error) {
    const reason: NfcReadFailureReason = error instanceof NfcReadError ? error.reason : 'FAILED';
    return reason === 'CANCELLED' ? { kind: 'CANCELLED' } : { kind: 'READ_FAILED', reason };
  }

  const resolution = await resolveTagUid(uid, deps.tags);
  if (!resolution.ok) {
    return { kind: 'UNKNOWN_TAG' };
  }
  if (resolution.tag.type !== 'STAND_POINT') {
    return { kind: 'NOT_A_STAND', tagType: resolution.tag.type };
  }

  const stamped = await deps.stamps.stampStand({
    userId: player.userId,
    standId: resolution.tag.standId,
    eventoId: player.eventoId,
  });
  switch (stamped.kind) {
    case 'NEW_STAMP':
      return { kind: 'NEW_STAMP', stand: stamped.stand, xp: stamped.xp.final_xp };
    case 'ALREADY_STAMPED':
      return { kind: 'ALREADY_STAMPED', stand: stamped.stand };
    case 'STAND_UNAVAILABLE':
      return { kind: 'STAND_UNAVAILABLE' };
  }
}

/** `success`: sello nuevo; `info`: ya lo tenía; `warning`: no se ha sellado nada. */
export type StampScanTone = 'success' | 'info' | 'warning';

/** Cómo se presenta un resultado: texto, icono, vibración y anuncio al lector de pantalla. */
export interface StampScanView {
  tone: StampScanTone;
  /** Icono visible distinto por resultado: no depende solo del color. */
  icon: string;
  title: string;
  message: string;
  haptic: HapticPattern;
  announcement: string;
}

function view(tone: StampScanTone, title: string, message: string): StampScanView {
  const icon = tone === 'success' ? '✓' : tone === 'info' ? 'i' : '!';
  // Sello nuevo: vibración corta de éxito. Lo demás no es un error del usuario: aviso.
  const haptic: HapticPattern = tone === 'success' ? 'success' : 'warning';
  // Sin punto tras un título que ya termina en signo («¡Sello conseguido!»).
  const separator = /[.!?]$/.test(title) ? ' ' : '. ';
  return { tone, icon, title, message, haptic, announcement: `${title}${separator}${message}` };
}

const READ_FAILED_MESSAGE: Record<NfcReadFailureReason, string> = {
  CANCELLED: 'Lectura cancelada.',
  TIMEOUT: 'No se ha detectado ninguna etiqueta. Vuelve a intentarlo.',
  UNSUPPORTED: 'Este móvil no puede leer NFC.',
  UNREADABLE: 'La etiqueta no es de Your Way. Busca el punto NFC del estand.',
  FAILED: 'No se pudo leer la etiqueta. Acércala de nuevo al móvil.',
};

/** Traduce el resultado a lo que ve y oye el asistente. `null` si canceló la lectura. */
export function describeStampScan(result: StampScanResult): StampScanView | null {
  switch (result.kind) {
    case 'NEW_STAMP':
      return view('success', '¡Sello conseguido!', `Has conseguido el sello de ${result.stand.name}. +${result.xp} XP.`);
    case 'ALREADY_STAMPED':
      return view('info', 'Ya tenías este sello', `Ya conseguiste el sello de ${result.stand.name}. No se suma otra vez.`);
    case 'NOT_A_STAND':
      return result.tagType === 'USER_WRISTBAND'
        ? view('warning', 'No es un estand', 'Has escaneado una pulsera. Para conseguir un sello, acerca el móvil al punto NFC de un estand.')
        : view('warning', 'No es un estand', 'Has escaneado el control de una puerta. Para conseguir un sello, acerca el móvil al punto NFC de un estand.');
    case 'UNKNOWN_TAG':
      return view('warning', 'Etiqueta desconocida', 'Esta etiqueta no pertenece a ningún estand del evento.');
    case 'STAND_UNAVAILABLE':
      return view('warning', 'Estand no disponible', 'Este estand no es de tu evento o ya no está activo.');
    case 'READ_FAILED':
      return view('warning', 'Error de lectura', READ_FAILED_MESSAGE[result.reason]);
    case 'CANCELLED':
      return null;
  }
}
