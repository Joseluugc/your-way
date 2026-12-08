import { addDatabaseChangeListener, useSQLiteContext } from 'expo-sqlite';
import { useNetworkState } from 'expo-network';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { AccessLogRepository } from '../database/AccessLogRepository';
import { DoorUserRepository } from '../database/DoorUserRepository';
import { MapRepository } from '../database/MapRepository';
import { PulseraRepository } from '../database/PulseraRepository';
import { pestanasPorPerfil } from '../domain/auth/roles';
import {
    describeDoorResult,
    processDoorScan,
    type DoorAccessDependencies,
    type DoorResultView,
    type DoorZone,
} from '../domain/b2b/doorAccess';
import { eventosDelPerfil } from '../domain/eventos/eventoActivo';
import type { AccessAction } from '../domain/map/mapTypes';
import { playHaptic } from '../lib/haptics';
import { useAuth } from '../providers/AuthProvider';
import { useGamification } from '../providers/GamificationProvider';
import { useNfcReader } from '../providers/NfcReaderProvider';
import { syncAccesosPendientes } from '../sync/accesosSync';
import { useNfcFeedback } from './useNfcFeedback';

/**
 * Control de accesos en puerta (TASK-25): zonas del evento, lectura de pulseras y aviso
 * del resultado. Todo se lee y se escribe en SQLite, así que funciona sin conexión. Con red,
 * al abrir Puertas y tras cada entrada o salida se suben las pendientes y se bajan las de las
 * demás puertas (`syncAccesosPendientes`).
 */
export function useDoorAccess() {
    const database = useSQLiteContext();
    const { perfil } = useAuth();
    const { reader } = useNfcReader();
    const { feedback, present, dismiss } = useNfcFeedback();
    const mounted = useRef(true);

    // Mismo criterio que la pestaña Puertas: STAFF del evento y ADMIN organizador.
    const canUse = perfil !== null && pestanasPorPerfil(perfil).includes('puertas');

    const [zones, setZones] = useState<DoorZone[]>([]);
    const [zonesLoaded, setZonesLoaded] = useState(false);
    const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
    /** Evento de las puertas: las pulseras se validan contra él (Spec 15, US-15.6). */
    const [eventoId, setEventoId] = useState<string | null>(null);
    const [scanning, setScanning] = useState(false);
    const [result, setResult] = useState<DoorResultView | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [reloadVersion, setReloadVersion] = useState(0);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    useEffect(() => {
        let active = true;
        const repository = new MapRepository(database);

        void repository
            .getEvents()
            .then((eventos) => eventosDelPerfil(eventos, perfil)[0]?.id ?? null)
            // Igual que el mapa: sin evento del perfil, se usan las zonas guardadas en el móvil.
            .then(async (eventId) => ({ eventId, loaded: await repository.getZones(eventId) }))
            .then(({ eventId, loaded }) => {
                if (!active) return;
                setEventoId(eventId);
                const doorZones = loaded.map(({ id, name, required_role }) => ({ id, name, required_role }));
                setZones(doorZones);
                setZonesLoaded(true);
                setSelectedZoneId((current) =>
                    current && doorZones.some((zone) => zone.id === current) ? current : doorZones[0]?.id ?? null,
                );
            })
            .catch(() => {
                if (active) {
                    setError('No se pudieron cargar las zonas del evento.');
                    setZonesLoaded(true);
                }
            });

        return () => {
            active = false;
        };
    }, [database, perfil, reloadVersion]);

    // Si el staff crea o edita zonas en el mapa, el selector se actualiza solo.
    useEffect(() => {
        const subscription = addDatabaseChangeListener(({ tableName }) => {
            if (tableName === 'zones' || tableName === 'eventos') {
                setReloadVersion((version) => version + 1);
            }
        });
        return () => subscription.remove();
    }, []);

    const { bus } = useGamification();
    const deps = useMemo<DoorAccessDependencies>(
        () => ({
            reader,
            tags: new PulseraRepository(database),
            users: new DoorUserRepository(database),
            accessLogs: new AccessLogRepository(database),
            // Una entrada válida da los logros de la sala (Spec 12, US-12.5).
            events: bus,
        }),
        [reader, database, bus],
    );

    const selectedZone = zones.find((zone) => zone.id === selectedZoneId) ?? null;

    const networkState = useNetworkState();
    const online = networkState.isConnected === true && networkState.isInternetReachable !== false;
    const sincronizarAccesos = useCallback(() => {
        if (!canUse || !eventoId || !online) return;
        syncAccesosPendientes(database, eventoId).catch((syncError: unknown) => {
            console.warn('No se pudieron sincronizar las entradas y salidas; se reintentará.', syncError);
        });
    }, [canUse, eventoId, online, database]);

    useEffect(() => {
        sincronizarAccesos();
    }, [sincronizarAccesos]);

    const scan = useCallback(
        async (action: AccessAction) => {
            if (!canUse || !selectedZone || scanning) return;
            if (!eventoId) {
                setError('No hay un evento activo en este móvil: sincroniza y vuelve a intentarlo.');
                return;
            }
            setScanning(true);
            setError(null);
            dismiss();
            try {
                const outcome = await processDoorScan(deps, eventoId, selectedZone, action);
                if (outcome.kind === 'ENTRY_GRANTED' || outcome.kind === 'EXIT_REGISTERED') {
                    sincronizarAccesos();
                }
                const next = describeDoorResult(outcome, selectedZone.name);
                if (!mounted.current) return;
                setResult(next);
                if (!next) return;
                if (next.nfcFeedback) {
                    // Correcto, acceso denegado o error de lectura: aviso común del equipo (Spec 06).
                    present(next.nfcFeedback, next.message);
                } else {
                    // Casos sin texto en useNfcFeedback: mismas tres vías con nuestro propio texto.
                    AccessibilityInfo.announceForAccessibility(next.announcement);
                    void playHaptic(next.haptic);
                }
            } catch {
                if (mounted.current) setError('No se pudo registrar el acceso. Inténtalo de nuevo.');
            } finally {
                if (mounted.current) setScanning(false);
            }
        },
        [canUse, selectedZone, scanning, eventoId, deps, dismiss, present, sincronizarAccesos],
    );

    const cancel = useCallback(() => {
        void reader.cancel();
    }, [reader]);

    const clearResult = useCallback(() => {
        setResult(null);
        dismiss();
    }, [dismiss]);

    return {
        canUse,
        zones,
        zonesLoaded,
        selectedZone,
        selectZone: setSelectedZoneId,
        scanning,
        result,
        feedback,
        error,
        scan,
        cancel,
        clearResult,
    };
}