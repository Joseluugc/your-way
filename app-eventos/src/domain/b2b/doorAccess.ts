// app-eventos/src/domain/b2b/doorAccess.ts
import type { ZoneEntryRegistered } from '../gamification/events.ts';
import type { HapticPattern, NfcReadResult } from '../nfc/nfcFeedback.ts';
import { NfcReadError, type NfcReader, type NfcReadFailureReason, type NfcTagRead } from '../nfc/nfcReader.ts';
import { normalizeTagUid } from '../nfc/nfcTag.ts';
import type { EtiquetaActiva } from '../nfc/vincularPulsera.ts';
import type { AccessAction, UserRole, UUID } from '../map/mapTypes';
import { AccessSequenceError } from './accessLog.ts';
import { validateZoneAccess } from './accessValidator.ts';

/**
 * Control de accesos en puerta (Spec 05, US-5.2; TASK-25; Spec 15, US-15.6).
 * Lógica pura: lee la pulsera, identifica a la persona, valida su rol contra la zona
 * y registra la entrada o la salida. No depende de React Native ni de Expo.
 *
 * La persona sale del registro NDEF `p1` de la pulsera (`yourway:p1:<user_id>:<evento_id>`), pero
 * solo se acepta si en el `nfc_tags` local ese UID de hardware es la pulsera activa de esa misma
 * persona en el evento: una pulsera regrabada, sustituida o liberada no da acceso. El rol sale
 * siempre del `users` local (el rol en el evento), nunca de la pulsera. Sin registro `p1` (las
 * pulseras demo del seed), la persona se resuelve por el UID en `nfc_tags`, como hasta ahora.
 */

/** Zona en la que el staff hace el control. */
export interface DoorZone {
    id: UUID;
    name: string;
    required_role: UserRole | null;
}

/** Persona dueña de la pulsera leída. */
export interface DoorUser {
    id: UUID;
    name: string;
    role: UserRole;
}

/** Persona tal y como está en el `users` local. */
export interface DoorUserRecord extends DoorUser {
    /** Evento del que es miembro activo según la última sincronización; `null` si ya no lo es. */
    eventoId: UUID | null;
}

/** Puerto para consultar a la persona de una pulsera. Lo implementa `DoorUserRepository`. */
export interface DoorUserLookupPort {
    findUserById(userId: UUID): Promise<DoorUserRecord | null>;
}

/** Etiquetas activas del evento en el `nfc_tags` local. Lo implementa `PulseraRepository`. */
export interface DoorTagLookupPort {
    /** Etiqueta activa del evento con ese UID (comparado normalizado), o `null`. */
    buscarEtiquetaActiva(eventoId: string, uid: string): Promise<EtiquetaActiva | null>;
}

/** Puerto para registrar entradas y salidas. Lo implementa `AccessLogRepository`. */
export interface AccessLogWriterPort {
    /** Devuelve el registro guardado; su `timestamp` es la hora de la entrada. */
    registerEntry(userId: UUID, zoneId: UUID): Promise<{ timestamp: string }>;
    registerExit(userId: UUID, zoneId: UUID): Promise<unknown>;
}

export interface DoorAccessDependencies {
    reader: NfcReader;
    tags: DoorTagLookupPort;
    users: DoorUserLookupPort;
    accessLogs: AccessLogWriterPort;
    /**
     * Bus de eventos: tras una entrada válida se publica `ZoneEntryRegistered` para que la
     * gamificación dé los logros de la sala (Spec 12, US-12.5).
     */
    events: { publish(name: 'ZoneEntryRegistered', payload: ZoneEntryRegistered): void };
}

export type DoorAccessResult =
    /** Entrada válida: se ha registrado ENTRY. */
    | { kind: 'ENTRY_GRANTED'; user: DoorUser }
    /** El rol no permite entrar en la zona: no se registra nada. */
    | { kind: 'ENTRY_DENIED'; user: DoorUser }
    /** Salida registrada (EXIT). */
    | { kind: 'EXIT_REGISTERED'; user: DoorUser }
    /** Ya consta dentro de la zona: no se registra una segunda entrada. */
    | { kind: 'ALREADY_INSIDE'; user: DoorUser }
    /** Intenta salir sin que conste su entrada. */
    | { kind: 'NOT_INSIDE'; user: DoorUser }
    /** La etiqueta es un punto fijo del evento (estand o sala), no una pulsera. */
    | { kind: 'NOT_A_WRISTBAND' }
    /** Sin registro `p1` ni pulsera con ese UID en el evento. */
    | { kind: 'UNLINKED_WRISTBAND' }
    /** El registro `p1` es de otro evento. */
    | { kind: 'OTHER_EVENT' }
    /**
     * El UID no es en local la pulsera activa de la persona del registro (regrabada, sustituida,
     * liberada o vinculada después de la última sincronización), o la persona no está en el móvil.
     */
    | { kind: 'UNKNOWN_WRISTBAND' }
    /** La pulsera es de una persona que ya no es miembro activo del evento. */
    | { kind: 'NOT_A_MEMBER'; user: DoorUser }
    /** El staff canceló la lectura. */
    | { kind: 'CANCELLED' }
    /** No se pudo leer la etiqueta (o no dio UID de hardware). */
    | { kind: 'READ_FAILED'; reason: NfcReadFailureReason };

/** Resultado de leer una pulsera: la persona o por qué no se pudo identificar. */
export type WristbandReadResult =
    | { kind: 'WRISTBAND'; user: DoorUser }
    | Extract<
          DoorAccessResult,
          {
              kind:
                  | 'NOT_A_WRISTBAND'
                  | 'UNLINKED_WRISTBAND'
                  | 'OTHER_EVENT'
                  | 'UNKNOWN_WRISTBAND'
                  | 'NOT_A_MEMBER'
                  | 'CANCELLED'
                  | 'READ_FAILED';
          }
      >;

/** ¿Es `userId` la persona de `etiqueta`? Los UUID se comparan sin distinguir mayúsculas. */
function esPulseraDe(etiqueta: EtiquetaActiva | null, userId: string): boolean {
    return etiqueta?.type === 'USER_WRISTBAND' && etiqueta.userId?.toLowerCase() === userId.toLowerCase();
}

/**
 * Lee una etiqueta e identifica a la persona de la pulsera en el evento `eventoId`. Solo usa la
 * base local: funciona sin conexión con lo que bajó la última sincronización. La usan el control
 * de puertas y el escaneo de salida de premios (Spec 12, US-12.7).
 */
export async function readWristband(
    deps: Pick<DoorAccessDependencies, 'reader' | 'tags' | 'users'>,
    eventoId: UUID,
): Promise<WristbandReadResult> {
    let read: NfcTagRead;
    try {
        read = await deps.reader.readTag();
    } catch (error) {
        const reason: NfcReadFailureReason = error instanceof NfcReadError ? error.reason : 'FAILED';
        return reason === 'CANCELLED' ? { kind: 'CANCELLED' } : { kind: 'READ_FAILED', reason };
    }

    const etiqueta = await deps.tags.buscarEtiquetaActiva(eventoId, read.uid);
    if (etiqueta && etiqueta.type !== 'USER_WRISTBAND') {
        return { kind: 'NOT_A_WRISTBAND' };
    }
    // La identidad física es el UID de hardware: un uid sacado de un texto NDEF se puede copiar.
    const uid = read.source === 'NDEF' ? null : normalizeTagUid(read.uid);
    if (!uid) {
        return { kind: 'READ_FAILED', reason: 'UNREADABLE' };
    }

    let userId: string;
    if (read.pulsera.ok) {
        if (read.pulsera.eventoId !== eventoId.toLowerCase()) return { kind: 'OTHER_EVENT' };
        if (!esPulseraDe(etiqueta, read.pulsera.userId)) return { kind: 'UNKNOWN_WRISTBAND' };
        userId = read.pulsera.userId;
    } else if (etiqueta?.userId) {
        // Sin registro `p1` (pulseras demo del seed): la persona sale del `nfc_tags` local.
        userId = etiqueta.userId;
    } else {
        return { kind: 'UNLINKED_WRISTBAND' };
    }

    const persona = await deps.users.findUserById(userId);
    if (!persona) {
        return { kind: 'UNKNOWN_WRISTBAND' };
    }
    const user: DoorUser = { id: persona.id, name: persona.name, role: persona.role };
    if (persona.eventoId?.toLowerCase() !== eventoId.toLowerCase()) {
        return { kind: 'NOT_A_MEMBER', user };
    }
    return { kind: 'WRISTBAND', user };
}

/** Lee una pulsera y procesa la entrada o la salida en la zona indicada. */
export async function processDoorScan(
    deps: DoorAccessDependencies,
    eventoId: UUID,
    zone: DoorZone,
    action: AccessAction,
): Promise<DoorAccessResult> {
    const lectura = await readWristband(deps, eventoId);
    if (lectura.kind !== 'WRISTBAND') {
        return lectura;
    }
    const { user } = lectura;

    try {
        if (action === 'ENTRY') {
            if (!validateZoneAccess(user.role, zone.required_role)) {
                return { kind: 'ENTRY_DENIED', user };
            }
            const entrada = await deps.accessLogs.registerEntry(user.id, zone.id);
            deps.events.publish('ZoneEntryRegistered', {
                v: 1,
                userId: user.id,
                zoneId: zone.id,
                registeredAt: entrada.timestamp,
            });
            return { kind: 'ENTRY_GRANTED', user };
        }
        await deps.accessLogs.registerExit(user.id, zone.id);
        return { kind: 'EXIT_REGISTERED', user };
    } catch (error) {
        if (error instanceof AccessSequenceError) {
            return error.violation === 'ALREADY_INSIDE'
                ? { kind: 'ALREADY_INSIDE', user }
                : { kind: 'NOT_INSIDE', user };
        }
        throw error;
    }
}


/** Color de la pantalla de resultado: verde, rojo o naranja. */
export type DoorResultTone = 'granted' | 'denied' | 'warning';

/** Cómo se presenta un resultado: pantalla completa, texto, vibración y lector de pantalla. */
export interface DoorResultView {
    tone: DoorResultTone;
    /** Icono visible distinto por resultado: no depende solo del color. */
    icon: string;
    title: string;
    message: string;
    /**
     * Resultado de `useNfcFeedback` cuando sus textos encajan (correcto, acceso denegado o
     * error de lectura). `null` en los demás casos: la pantalla usa su propio texto.
     */
    nfcFeedback: NfcReadResult | null;
    /** Vibración cuando no se usa `useNfcFeedback`. */
    haptic: HapticPattern;
    /** Texto completo que se anuncia al lector de pantalla. */
    announcement: string;
}

function view(
    tone: DoorResultTone,
    title: string,
    message: string,
    nfcFeedback: NfcReadResult | null,
): DoorResultView {
    const icon = tone === 'granted' ? '✓' : tone === 'denied' ? '✕' : '!';
    const haptic: HapticPattern = tone === 'granted' ? 'success' : tone === 'denied' ? 'error' : 'warning';
    return { tone, icon, title, message, nfcFeedback, haptic, announcement: `${title}. ${message}` };
}

/** Traduce el resultado de una lectura a lo que ve y oye el staff. `null` si se canceló. */
export function describeDoorResult(result: DoorAccessResult, zoneName: string): DoorResultView | null {
    switch (result.kind) {
        case 'ENTRY_GRANTED':
            return view('granted', 'Acceso permitido', `${result.user.name} puede entrar en ${zoneName}. Entrada registrada.`, 'SUCCESS');
        case 'EXIT_REGISTERED':
            return view('granted', 'Salida registrada', `${result.user.name} ha salido de ${zoneName}.`, 'SUCCESS');
        case 'ENTRY_DENIED':
            return view('denied', 'Acceso denegado', `${result.user.name} no tiene permiso para entrar en ${zoneName}.`, 'ACCESS_DENIED');
        case 'ALREADY_INSIDE':
            return view('warning', 'Ya está dentro', `${result.user.name} ya consta dentro de ${zoneName}. No se registra otra entrada.`, null);
        case 'NOT_INSIDE':
            return view('warning', 'No consta su entrada', `No consta que ${result.user.name} haya entrado en ${zoneName}. No se registra la salida.`, null);
        case 'NOT_A_WRISTBAND':
            return view('warning', 'No es una pulsera', 'Has escaneado un estand o un punto de control. Escanea la pulsera de la persona.', null);
        case 'UNLINKED_WRISTBAND':
            return view('warning', 'Pulsera sin vincular', 'Esta pulsera no está vinculada a nadie del evento. La persona puede vincularla en «Mi pulsera».', null);
        case 'OTHER_EVENT':
            return view('denied', 'Pulsera de otro evento', `Esta pulsera es de otro evento: no da acceso a ${zoneName}.`, null);
        case 'UNKNOWN_WRISTBAND':
            return view('warning', 'Pulsera no reconocida', 'Puede estar sustituida o sin sincronizar. Sincroniza el móvil y vuelve a intentarlo.', null);
        case 'NOT_A_MEMBER':
            return view('denied', 'Ya no es miembro', `${result.user.name} ya no es miembro activo del evento: no puede entrar en ${zoneName}.`, null);
        case 'READ_FAILED':
            return view('warning', 'Error de lectura', 'No se pudo leer la pulsera. Acércala de nuevo al móvil.', 'READ_ERROR');
        case 'CANCELLED':
            return null;
    }
}