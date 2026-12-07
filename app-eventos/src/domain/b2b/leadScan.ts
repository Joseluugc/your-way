/**
 * Lectura networking: guardar el contacto de otra persona leyendo su pulsera (Spec 15, US-15.4;
 * US-5.1 de la Spec 05). TypeScript puro: no depende de React Native ni de Expo.
 *
 * Offline-first: lee la etiqueta con `NfcReader`, interpreta el registro `p1` de la pulsera
 * (`yourway:p1:<user_id>:<evento_id>`) y, si es de otra persona del mismo evento, guarda el lead
 * en SQLite como `pending`. Nunca consulta la red: `syncLeads` lo sube y trae sus datos de
 * contacto. La persona escaneada no recibe ningún aviso.
 *
 * Quién es la persona lo dice el registro NDEF; el UID de hardware se guarda en `tag_uid` para
 * que el servidor (`lead_valido`, migración 0018) compruebe que esa pulsera era suya.
 */

import type { HapticPattern } from '../nfc/nfcFeedback.ts';
import { NfcReadError, type NfcReader, type NfcReadFailureReason, type NfcTagRead } from '../nfc/nfcReader.ts';
import { normalizeTagUid } from '../nfc/nfcTag.ts';
import type { EtiquetaActiva } from '../nfc/vincularPulsera.ts';

/** Etiquetas del evento en el `nfc_tags` local. Lo implementa `PulseraRepository`. */
export interface EtiquetaEventoLookupPort {
  /** Etiqueta activa del evento con ese UID (comparado normalizado), o `null`. */
  buscarEtiquetaActiva(eventoId: string, uid: string): Promise<EtiquetaActiva | null>;
}

/** Lead recién capturado, tal y como se guarda en el `leads` local. */
export interface NuevoLead {
  id: string;
  eventoId: string;
  scannerUserId: string;
  scannedUserId: string;
  /** UID de hardware normalizado de la pulsera leída. */
  tagUid: string;
  scannedAt: string;
}

/** Persistencia local de los leads. Lo implementa `LeadRepository`. */
export interface LeadCapturePort {
  /** ¿Hay ya un lead activo de esta pareja en el evento? */
  existeContacto(eventoId: string, scannerUserId: string, scannedUserId: string): Promise<boolean>;
  /**
   * Inserta el lead como `pending`, con los datos de contacto vacíos. Devuelve `false` (sin
   * escribir nada) si ya había un lead activo de la misma pareja en el evento.
   */
  guardarLeadNuevo(lead: NuevoLead): Promise<boolean>;
  /**
   * Nombre de la persona si ya se conoce en el móvil (un lead anterior ya sincronizado o el
   * `users` local), o `null` si llegará con la sincronización.
   */
  nombreConocido(scannerUserId: string, scannedUserId: string): Promise<string | null>;
}

export interface LeadScanDependencies {
  reader: NfcReader;
  etiquetas: EtiquetaEventoLookupPort;
  leads: LeadCapturePort;
  now: () => Date;
  newId: () => string;
}

/** Quién escanea: un miembro del evento activo. */
export interface LeadScanner {
  userId: string;
  eventoId: string;
}

export type LeadScanResult =
  /** Lead nuevo guardado como pendiente. `nombre` es `null` si sus datos llegarán al sincronizar. */
  | { kind: 'NEW_CONTACT'; scannedUserId: string; nombre: string | null }
  /** Ya había un lead de esta persona en el evento: no se escribe nada. */
  | { kind: 'ALREADY_CONTACT'; scannedUserId: string; nombre: string | null }
  | { kind: 'OWN_WRISTBAND' }
  /** La pulsera está vinculada a otro evento. */
  | { kind: 'OTHER_EVENT' }
  /** La etiqueta no lleva el registro `p1` de Your Way. */
  | { kind: 'UNLINKED_WRISTBAND' }
  /** Es un punto fijo (estand o sala) del evento según el `nfc_tags` local. */
  | { kind: 'NOT_A_WRISTBAND' }
  /** El registro es de una versión que esta app no entiende. */
  | { kind: 'UNSUPPORTED_VERSION' }
  | { kind: 'CANCELLED' }
  | { kind: 'READ_FAILED'; reason: NfcReadFailureReason };

/**
 * Lee una pulsera y, si es de otra persona del evento, guarda su lead. Un error de la base local
 * se propaga; los de la lectura salen como `READ_FAILED` o `CANCELLED`.
 */
export async function processLeadScan(
  deps: LeadScanDependencies,
  scanner: LeadScanner,
): Promise<LeadScanResult> {
  let read: NfcTagRead;
  try {
    read = await deps.reader.readTag();
  } catch (error) {
    const reason: NfcReadFailureReason = error instanceof NfcReadError ? error.reason : 'FAILED';
    return reason === 'CANCELLED' ? { kind: 'CANCELLED' } : { kind: 'READ_FAILED', reason };
  }

  const etiqueta = await deps.etiquetas.buscarEtiquetaActiva(scanner.eventoId, read.uid);
  if (etiqueta && etiqueta.type !== 'USER_WRISTBAND') {
    return { kind: 'NOT_A_WRISTBAND' };
  }

  // El servidor necesita el UID de hardware para comprobar que la pulsera era de esa persona:
  // un uid sacado del registro `yourway:w:` de un punto fijo no sirve.
  const tagUid = read.source === 'NDEF' ? null : normalizeTagUid(read.uid);
  if (!tagUid) {
    return { kind: 'READ_FAILED', reason: 'UNREADABLE' };
  }

  const registro = read.pulsera;
  if (!registro.ok) {
    return registro.motivo === 'UNSUPPORTED_VERSION'
      ? { kind: 'UNSUPPORTED_VERSION' }
      : { kind: 'UNLINKED_WRISTBAND' };
  }
  const userId = scanner.userId.toLowerCase();
  if (registro.userId === userId || (etiqueta && etiqueta.userId?.toLowerCase() === userId)) {
    return { kind: 'OWN_WRISTBAND' };
  }
  if (registro.eventoId !== scanner.eventoId.toLowerCase()) {
    return { kind: 'OTHER_EVENT' };
  }

  const scannedUserId = registro.userId;
  if (await deps.leads.existeContacto(scanner.eventoId, scanner.userId, scannedUserId)) {
    const nombre = await deps.leads.nombreConocido(scanner.userId, scannedUserId);
    return { kind: 'ALREADY_CONTACT', scannedUserId, nombre };
  }
  const creado = await deps.leads.guardarLeadNuevo({
    id: deps.newId(),
    eventoId: scanner.eventoId,
    scannerUserId: scanner.userId,
    scannedUserId,
    tagUid,
    scannedAt: deps.now().toISOString(),
  });
  const nombre = await deps.leads.nombreConocido(scanner.userId, scannedUserId);
  return creado
    ? { kind: 'NEW_CONTACT', scannedUserId, nombre }
    : { kind: 'ALREADY_CONTACT', scannedUserId, nombre };
}

/** `success`: contacto nuevo; `info`: ya lo tenía; `warning`: no se ha guardado nada. */
export type LeadScanTone = 'success' | 'info' | 'warning';

/** Cómo se presenta un resultado: texto, icono, vibración y anuncio al lector de pantalla. */
export interface LeadScanView {
  tone: LeadScanTone;
  /** Icono visible distinto por resultado: no depende solo del color. */
  icon: string;
  title: string;
  message: string;
  haptic: HapticPattern;
  announcement: string;
}

function view(tone: LeadScanTone, title: string, message: string): LeadScanView {
  const icon = tone === 'success' ? '✓' : tone === 'info' ? 'i' : '!';
  // Contacto nuevo: vibración corta de éxito. Lo demás no es un error del usuario: aviso.
  const haptic: HapticPattern = tone === 'success' ? 'success' : 'warning';
  const separator = /[.!?]$/.test(title) ? ' ' : '. ';
  return { tone, icon, title, message, haptic, announcement: `${title}${separator}${message}` };
}

const READ_FAILED_MESSAGE: Record<NfcReadFailureReason, string> = {
  CANCELLED: 'Lectura cancelada.',
  TIMEOUT: 'No se ha detectado ninguna pulsera. Vuelve a intentarlo.',
  UNSUPPORTED: 'Este móvil no puede leer NFC.',
  UNREADABLE: 'No se pudo identificar la pulsera. Acércala de nuevo al móvil.',
  FAILED: 'No se pudo leer la pulsera. Acércala de nuevo al móvil.',
};

/** Mensaje de un contacto sin datos aún en el móvil. */
export const MENSAJE_DATOS_AL_SINCRONIZAR =
  'Verás sus datos cuando haya conexión: se completarán al sincronizar.';

/** Traduce el resultado a lo que ve y oye quien escanea. `null` si canceló la lectura. */
export function describeLeadScan(result: LeadScanResult): LeadScanView | null {
  switch (result.kind) {
    case 'NEW_CONTACT':
      return result.nombre
        ? view('success', 'Contacto guardado', `Has guardado el contacto de ${result.nombre}.`)
        : view('success', 'Contacto guardado', MENSAJE_DATOS_AL_SINCRONIZAR);
    case 'ALREADY_CONTACT':
      return view(
        'info',
        'Ya tenías este contacto',
        result.nombre
          ? `${result.nombre} ya está en tus contactos de este evento.`
          : 'Esta persona ya está en tus contactos de este evento.',
      );
    case 'OWN_WRISTBAND':
      return view('warning', 'Es tu pulsera', 'Acerca el móvil a la pulsera de otra persona para guardar su contacto.');
    case 'OTHER_EVENT':
      return view('warning', 'Pulsera de otro evento', 'Solo puedes guardar contactos de personas de tu evento.');
    case 'UNLINKED_WRISTBAND':
      return view(
        'warning',
        'Pulsera sin vincular',
        'Esta pulsera no es de Your Way o aún no está vinculada. Su dueño puede vincularla en «Mi pulsera».',
      );
    case 'NOT_A_WRISTBAND':
      return view(
        'warning',
        'No es una pulsera',
        'Es el punto NFC de un estand o de una puerta. Acerca el móvil a la pulsera de una persona.',
      );
    case 'UNSUPPORTED_VERSION':
      return view('warning', 'Actualiza la app', 'Esta pulsera se grabó con una versión más nueva de Your Way.');
    case 'READ_FAILED':
      return view('warning', 'Error de lectura', READ_FAILED_MESSAGE[result.reason]);
    case 'CANCELLED':
      return null;
  }
}
