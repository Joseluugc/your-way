import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { NfcTagRepository, type UserWithoutWristband } from '../database/NfcTagRepository';
import { NfcWriteError, type NfcAvailability, type NfcWriteFailureReason } from '../domain/nfc/nfcReader';
import type { RegistroPulsera } from '../domain/nfc/pulseraNdef';
import { scanTag, type NfcScanRecord, type ScanOutcome } from '../domain/nfc/scanTag';
import { generateUuidV4 } from '../domain/map/manageStand';
import { systemClock } from '../lib/systemAdapters';
import { useAuth } from '../providers/AuthProvider';
import { useNfcReader } from '../providers/NfcReaderProvider';

/** Resultado de la última grabación de prueba del registro de pulsera (Spec 15). */
export type NfcPocWriteOutcome =
  | { ok: true; uid: string; record: RegistroPulsera }
  | { ok: false; reason: NfcWriteFailureReason; message: string };

export interface NfcPocState {
  availability: NfcAvailability | 'CHECKING';
  scanning: boolean;
  writing: boolean;
  lastWrite: NfcPocWriteOutcome | null;
  lastOutcome: ScanOutcome | null;
  history: NfcScanRecord[];
  usersWithoutWristband: UserWithoutWristband[];
  error: string | null;
}

/** Prueba de concepto de la Spec 02: lector NFC (real o simulado) + resolución en SQLite. */
export function useNfcPoc() {
  const database = useSQLiteContext();
  const repository = useMemo(() => new NfcTagRepository(database), [database]);
  const { reader, kind, simulationAvailable, forceSimulated, setForceSimulated } = useNfcReader();
  const { perfil } = useAuth();
  /** Registro de la persona con sesión en su evento activo; `null` sin evento (p. ej. `ADMIN`). */
  const ownRecord = useMemo<RegistroPulsera | null>(
    () => (perfil?.evento ? { userId: perfil.id, eventoId: perfil.evento.id } : null),
    [perfil],
  );
  const mounted = useRef(true);
  const [state, setState] = useState<NfcPocState>({
    availability: 'CHECKING',
    scanning: false,
    writing: false,
    lastWrite: null,
    lastOutcome: null,
    history: [],
    usersWithoutWristband: [],
    error: null,
  });

  const refreshAvailability = useCallback(async () => {
    const availability = await reader.getAvailability();
    if (mounted.current) {
      setState((previous) => ({ ...previous, availability }));
    }
  }, [reader]);

  const refreshData = useCallback(async () => {
    try {
      const [history, usersWithoutWristband] = await Promise.all([
        repository.listRecentScans(),
        repository.listUsersWithoutWristband(),
      ]);
      if (mounted.current) {
        setState((previous) => ({ ...previous, history, usersWithoutWristband }));
      }
    } catch (error) {
      if (mounted.current) {
        setState((previous) => ({ ...previous, error: String(error) }));
      }
    }
  }, [repository]);

  useEffect(() => {
    mounted.current = true;
    void refreshAvailability();
    void refreshData();
    // Al volver de los ajustes de NFC se comprueba otra vez sin reiniciar la app.
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') {
        void refreshAvailability();
      }
    });
    return () => {
      mounted.current = false;
      subscription.remove();
      void reader.cancel();
    };
  }, [reader, kind, refreshAvailability, refreshData]);

  const scan = useCallback(async () => {
    setState((previous) => ({ ...previous, scanning: true, error: null }));
    try {
      const outcome = await scanTag({
        reader,
        repository,
        now: systemClock.now,
        newId: generateUuidV4,
      });
      if (mounted.current) {
        setState((previous) => ({ ...previous, lastOutcome: outcome }));
      }
    } catch (error) {
      if (mounted.current) {
        setState((previous) => ({ ...previous, error: String(error) }));
      }
    } finally {
      if (mounted.current) {
        setState((previous) => ({ ...previous, scanning: false }));
      }
      await refreshData();
    }
  }, [reader, repository, refreshData]);

  /**
   * Solo para probar el adaptador en un dispositivo: graba `yourway:p1:<mi user_id>:<evento>`
   * sin pedir la vinculación al servidor (eso es la US-15.1) ni tocar `nfc_tags`.
   */
  const writeOwnWristband = useCallback(async () => {
    if (!ownRecord) return;
    setState((previous) => ({ ...previous, writing: true, error: null, lastWrite: null }));
    try {
      const result = await reader.writeWristband(async () => ({
        write: true,
        record: ownRecord,
        value: null,
      }));
      if (mounted.current) {
        setState((previous) => ({
          ...previous,
          lastWrite: { ok: true, uid: result.uid, record: ownRecord },
        }));
      }
    } catch (error) {
      if (mounted.current) {
        setState((previous) =>
          error instanceof NfcWriteError
            ? { ...previous, lastWrite: { ok: false, reason: error.reason, message: error.message } }
            : { ...previous, error: String(error) },
        );
      }
    } finally {
      if (mounted.current) {
        setState((previous) => ({ ...previous, writing: false }));
      }
    }
  }, [reader, ownRecord]);

  const linkTestWristband = useCallback(
    async (uid: string, userId: string) => {
      try {
        await repository.linkTestWristband(uid, userId);
        setState((previous) => ({ ...previous, lastOutcome: null }));
      } catch (error) {
        setState((previous) => ({ ...previous, error: String(error) }));
      }
      await refreshData();
    },
    [repository, refreshData],
  );

  return {
    ...state,
    kind,
    simulationAvailable,
    forceSimulated,
    setForceSimulated,
    scan,
    canWriteOwnWristband: ownRecord !== null,
    writeOwnWristband,
    cancel: () => reader.cancel(),
    openSettings: () => reader.openSettings(),
    linkTestWristband,
  };
}
