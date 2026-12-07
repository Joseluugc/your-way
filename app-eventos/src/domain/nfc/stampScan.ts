/**
 * Escáner de sellos (TASK-22). Lógica pura: lee una etiqueta con `NfcReader`, la resuelve
 * contra las etiquetas activas del evento en `nfc_tags` (Spec 16: solo por su UID físico) y, si es
 * el punto NFC de un estand, pide el sello. No depende de React
 * Native ni de Expo, y solo usa la base local: funciona en modo avión.
 *
 * Spec 13: si el estand tiene reto y el asistente aún no lo ha superado, no se sella: se devuelve
 * `CHALLENGE_REQUIRED` (quedan intentos) o `CHALLENGE_EXHAUSTED` (gastó los 3). El sello tras
 * superar el reto lo crea `completarReto`.
 */
import type { EventAchievement } from '../gamification/logrosEvento.ts';
import type { StampedStand, StampPreview, StampStandInput, StampStandResult } from '../gamification/stamp.ts';
import { condicionReto } from '../retos/condicion.ts';
import { estadoRetoDelAsistente } from '../retos/intentos.ts';
import { MAX_INTENTOS_RETO, type ResultadoIntento, type RetoStand } from '../retos/reto.ts';
import type { HapticPattern } from './nfcFeedback.ts';
import { NfcReadError, type NfcReader, type NfcReadFailureReason } from './nfcReader.ts';
import { classifyTagRow, normalizeTagUid, type NfcTagEventLookupPort } from './nfcTag.ts';

/** Puerto para sellar un estand. Lo implementa `StampRepository`. */
export interface StampWriterPort {
  stampStand(input: StampStandInput): Promise<StampStandResult>;
  previewStamp(input: StampStandInput): Promise<StampPreview>;
}

/** Reto del estand e intentos del asistente (Spec 13). Lo implementa `RetoRepository`. */
export interface RetoLookupPort {
  getRetoDeStand(standId: string): Promise<RetoStand | null>;
  getResultadosIntentos(userId: string, standId: string): Promise<ResultadoIntento[]>;
}

export interface StampScanDependencies {
  reader: NfcReader;
  tags: NfcTagEventLookupPort;
  stamps: StampWriterPort;
  retos: RetoLookupPort;
}

/** Quién escanea: el asistente y su evento activo. */
export interface StampScanPlayer {
  userId: string;
  eventoId: string;
}

export type StampScanResult =
  /** Sello nuevo guardado, con los puntos ganados. */
  | { kind: 'NEW_STAMP'; stand: StampedStand; xp: number; logros: EventAchievement[] }
  /** Ya tenía el sello: no se escribe nada. */
  | { kind: 'ALREADY_STAMPED'; stand: StampedStand }
  /** El estand tiene un reto sin superar y quedan intentos: hay que jugarlo antes del sello. */
  | { kind: 'CHALLENGE_REQUIRED'; stand: StampedStand; reto: RetoStand; intentosRestantes: number }
  /** Gastó los 3 intentos sin superar el reto: no hay sello (definitivo). */
  | { kind: 'CHALLENGE_EXHAUSTED'; stand: StampedStand }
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
  let read;
  try {
    read = await deps.reader.readTag();
  } catch (error) {
    const reason: NfcReadFailureReason = error instanceof NfcReadError ? error.reason : 'FAILED';
    return reason === 'CANCELLED' ? { kind: 'CANCELLED' } : { kind: 'READ_FAILED', reason };
  }
  // Spec 16: la pegatina se identifica por su UID físico; un texto NDEF se puede copiar.
  if (read.source === 'NDEF') {
    return { kind: 'READ_FAILED', reason: 'UNREADABLE' };
  }
  const uid = normalizeTagUid(read.uid);
  if (!uid) {
    return { kind: 'UNKNOWN_TAG' };
  }

  // Solo las etiquetas del evento activo: la misma pegatina puede estar en otro evento.
  const resolution = classifyTagRow(uid, await deps.tags.findByUidInEvent(player.eventoId, uid));
  if (!resolution.ok) {
    return { kind: 'UNKNOWN_TAG' };
  }
  if (resolution.tag.type !== 'STAND_POINT') {
    return { kind: 'NOT_A_STAND', tagType: resolution.tag.type };
  }

  const input: StampStandInput = {
    userId: player.userId,
    standId: resolution.tag.standId,
    eventoId: player.eventoId,
  };
  // Ya sellado o no disponible tienen prioridad sobre el reto: no se abre el reto.
  const preview = await deps.stamps.previewStamp(input);
  if (preview.kind === 'STAND_UNAVAILABLE') return { kind: 'STAND_UNAVAILABLE' };
  if (preview.kind === 'ALREADY_STAMPED') return { kind: 'ALREADY_STAMPED', stand: preview.stand };

  const reto = await deps.retos.getRetoDeStand(input.standId);
  if (reto) {
    const estado = estadoRetoDelAsistente(await deps.retos.getResultadosIntentos(input.userId, input.standId));
    // Superado sin sello no debería pasar (`completarReto` guarda ambos a la vez): se sella.
    if (!estado.superado) {
      return estado.intentosRestantes > 0
        ? { kind: 'CHALLENGE_REQUIRED', stand: preview.stand, reto, intentosRestantes: estado.intentosRestantes }
        : { kind: 'CHALLENGE_EXHAUSTED', stand: preview.stand };
    }
  }

  const stamped = await deps.stamps.stampStand(input);
  switch (stamped.kind) {
    case 'NEW_STAMP':
      return { kind: 'NEW_STAMP', stand: stamped.stand, xp: stamped.xp.final_xp, logros: stamped.logros };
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

/** « Logro conseguido: X.» / « Logros conseguidos: X, Y.»; vacío si no hay ninguno. */
export function textoLogrosConseguidos(logros: readonly EventAchievement[]): string {
  if (logros.length === 0) return '';
  const nombres = logros.map((logro) => logro.nombre).join(', ');
  return logros.length === 1 ? ` Logro conseguido: ${nombres}.` : ` Logros conseguidos: ${nombres}.`;
}

/** Traduce el resultado a lo que ve y oye el asistente. `null` si canceló la lectura. */
export function describeStampScan(result: StampScanResult): StampScanView | null {
  switch (result.kind) {
    case 'NEW_STAMP':
      return view(
        'success',
        '¡Sello conseguido!',
        `Has conseguido el sello de ${result.stand.name}. +${result.xp} XP.${textoLogrosConseguidos(result.logros)}`,
      );
    case 'ALREADY_STAMPED':
      return view('info', 'Ya tenías este sello', `Ya conseguiste el sello de ${result.stand.name}. No se suma otra vez.`);
    case 'CHALLENGE_REQUIRED': {
      const intento = MAX_INTENTOS_RETO - result.intentosRestantes + 1;
      return view(
        'info',
        'Supera el reto del estand',
        `Para conseguir el sello de ${result.stand.name}: ${condicionReto(result.reto)} Intento ${intento} de ${MAX_INTENTOS_RETO}.`,
      );
    }
    case 'CHALLENGE_EXHAUSTED':
      return view(
        'warning',
        'Reto agotado',
        `Has agotado los ${MAX_INTENTOS_RETO} intentos de este reto. No puedes conseguir el sello de ${result.stand.name}.`,
      );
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
