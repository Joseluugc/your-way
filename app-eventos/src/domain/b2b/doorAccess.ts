// app-eventos/src/domain/b2b/doorAccess.ts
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
    registerEntry(userId: UUID, zoneId: UUID): Promise<unknown>;
    registerExit(userId: UUID, zoneId: UUID): Promise<unknown>;
}

export interface DoorAccessDependencies {
    reader: NfcReader;
    tags: NfcTagLookupPort;
    users: DoorUserLookupPort;
    accessLogs: AccessLogWriterPort;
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

/** Lee una pulsera y procesa la entrada o la salida en la zona indicada. */
export async function processDoorScan(
    deps: DoorAccessDependencies,
    zone: DoorZone,
    action: AccessAction,
): Promise<DoorAccessResult> {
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
    if (!user) {
        return { kind: 'UNKNOWN_WRISTBAND' };
    }

    try {
        if (action === 'ENTRY') {
            if (!validateZoneAccess(user.role, zone.required_role)) {
                return { kind: 'ENTRY_DENIED', user };
            }
            await deps.accessLogs.registerEntry(user.id, zone.id);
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