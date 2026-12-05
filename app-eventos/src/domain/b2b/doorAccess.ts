// app-eventos/src/domain/b2b/doorAccess.ts
import type { ZoneEntryRegistered } from '../gamification/events.ts';
import type { HapticPattern, NfcReadResult } from '../nfc/nfcFeedback.ts';
import { NfcReadError, type NfcReader, type NfcReadFailureReason } from '../nfc/nfcReader.ts';
import { resolveTagUid, type NfcTagLookupPort } from '../nfc/nfcTag.ts';
import type { AccessAction, UserRole, UUID } from '../map/mapTypes';
import { AccessSequenceError } from './accessLog.ts';
import { validateZoneAccess } from './accessValidator.ts';

/**
 * Control de accesos en puerta (Spec 05, US-5.2; TASK-25).
 * Lógica pura: lee la pulsera, identifica a la persona, valida su rol contra la zona
 * y registra la entrada o la salida. No depende de React Native ni de Expo.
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

/** Puerto para consultar a la persona de una pulsera. */
export interface DoorUserLookupPort {
    findUserById(userId: UUID): Promise<DoorUser | null>;
}

/** Puerto para registrar entradas y salidas. Lo implementa `AccessLogRepository`. */
export interface AccessLogWriterPort {
    /** Devuelve el registro guardado; su `timestamp` es la hora de la entrada. */
    registerEntry(userId: UUID, zoneId: UUID): Promise<{ timestamp: string }>;
    registerExit(userId: UUID, zoneId: UUID): Promise<unknown>;
}

export interface DoorAccessDependencies {
    reader: NfcReader;
    tags: NfcTagLookupPort;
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
    /** La etiqueta no es una pulsera de asistente (estand, punto de control...). */
    | { kind: 'NOT_A_WRISTBAND' }
    /** Etiqueta desconocida, con uid inválido o pulsera sin persona asociada. */
    | { kind: 'UNKNOWN_WRISTBAND' }
    /** El staff canceló la lectura. */
    | { kind: 'CANCELLED' }
    /** No se pudo leer la etiqueta. */
    | { kind: 'READ_FAILED'; reason: NfcReadFailureReason };

/** Resultado de leer una pulsera: la persona o por qué no se pudo identificar. */
export type WristbandReadResult =
    | { kind: 'WRISTBAND'; user: DoorUser }
    | Extract<DoorAccessResult, { kind: 'NOT_A_WRISTBAND' | 'UNKNOWN_WRISTBAND' | 'CANCELLED' | 'READ_FAILED' }>;

/**
 * Lee una etiqueta e identifica a la persona de la pulsera. La usan el control de puertas y el
 * escaneo de salida de premios (Spec 12, US-12.7).
 */
export async function readWristband(
    deps: Pick<DoorAccessDependencies, 'reader' | 'tags' | 'users'>,
): Promise<WristbandReadResult> {
    let uid: string;
    try {
        uid = (await deps.reader.readTag()).uid;
    } catch (error) {
        const reason: NfcReadFailureReason = error instanceof NfcReadError ? error.reason : 'FAILED';
        return reason === 'CANCELLED' ? { kind: 'CANCELLED' } : { kind: 'READ_FAILED', reason };
    }

    const resolution = await resolveTagUid(uid, deps.tags);
    if (!resolution.ok) {
        return { kind: 'UNKNOWN_WRISTBAND' };
    }
    if (resolution.tag.type !== 'USER_WRISTBAND') {
        return { kind: 'NOT_A_WRISTBAND' };
    }

    const user = await deps.users.findUserById(resolution.tag.userId);
    return user ? { kind: 'WRISTBAND', user } : { kind: 'UNKNOWN_WRISTBAND' };
}

/** Lee una pulsera y procesa la entrada o la salida en la zona indicada. */
export async function processDoorScan(
    deps: DoorAccessDependencies,
    zone: DoorZone,
    action: AccessAction,
): Promise<DoorAccessResult> {
    const lectura = await readWristband(deps);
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
        case 'UNKNOWN_WRISTBAND':
            return view('warning', 'Pulsera desconocida', 'Esta pulsera no está asociada a ninguna persona del evento.', null);
        case 'READ_FAILED':
            return view('warning', 'Error de lectura', 'No se pudo leer la pulsera. Acércala de nuevo al móvil.', 'READ_ERROR');
        case 'CANCELLED':
            return null;
    }
}