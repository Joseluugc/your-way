import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { NfcTagRepository } from '../database/NfcTagRepository';
import { RetoRepository } from '../database/RetoRepository';
import { StampRepository } from '../database/StampRepository';
import { anunciarLogrosConseguidos } from '../domain/gamification/logrosConseguidos';
import {
  anunciarRecompensas,
  recompensasDeLogros,
  recompensasDeSello,
} from '../domain/gamification/recompensas';
import { anunciarSelloConseguido, type StampedStand } from '../domain/gamification/stamp';
import type { OpcionReto } from '../domain/retos/intentos';
import {
  describeStampScan,
  processStampScan,
  type StampScanDependencies,
  type StampScanView,
} from '../domain/nfc/stampScan';
import { playHaptic } from '../lib/haptics';
import { systemClock } from '../lib/systemAdapters';
import { useAuth } from '../providers/AuthProvider';
import { useGamification } from '../providers/GamificationProvider';
import { useNfcReader } from '../providers/NfcReaderProvider';

/**
 * Retos entre los que el asistente elige antes del sello (Spec 13 y 17): uno o dos (quiz primero).
 * Con dos, el que empiece bloquea el otro.
 */
export interface RetoPendiente {
  stand: StampedStand;
  opciones: OpcionReto[];
}

/**
 * Escáner de sellos (TASK-22): lee el punto NFC de un estand (real o simulado) y guarda el
 * sello en SQLite. No usa la red, así que funciona en modo avión.
 *
 * Spec 13 y 17: si el estand tiene retos sin superar, no se sella y `retoPendiente` indica qué
 * retos puede jugar y cuántos intentos quedan; la pantalla del reto lo abre y lo cierra con
 * `cerrarReto`.
 */
export function useStampScanner() {
  const database = useSQLiteContext();
  const { perfil } = useAuth();
  const { bus, sincronizar } = useGamification();
  const { reader } = useNfcReader();
  const mounted = useRef(true);

  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<StampScanView | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * Estand recién sellado, para valorarlo (Spec 14b, US-14b.2). Cuando la TASK-53 entregue
   * `ValorarStandModal`, `ScannerScreen` lo abrirá con este estand y lo cerrará con
   * `cerrarValoracion`. Si no se valora, queda «sin valorar» en el pasaporte.
   */
  const [standParaValorar, setStandParaValorar] = useState<StampedStand | null>(null);
  const [retoPendiente, setRetoPendiente] = useState<RetoPendiente | null>(null);

  const player = perfil?.evento ? { userId: perfil.id, eventoId: perfil.evento.id } : null;
  const userId = player?.userId;
  const eventoId = player?.eventoId;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void reader.cancel();
    };
  }, [reader]);

  const deps = useMemo<StampScanDependencies>(
    () => ({
      reader,
      tags: new NfcTagRepository(database),
      stamps: new StampRepository(database),
      retos: new RetoRepository(database),
    }),
    [reader, database],
  );

  const scan = useCallback(async () => {
    if (!userId || !eventoId || scanning) return;
    setScanning(true);
    setError(null);
    setResult(null);
    setRetoPendiente(null);
    try {
      const outcome = await processStampScan(deps, { userId, eventoId });
      // El sello ya está en SQLite: se sube en cuanto haya red (Spec 12, premio de salida).
      if (outcome.kind === 'NEW_STAMP') sincronizar();
      if (!mounted.current) return;
      const next = describeStampScan(outcome);
      setResult(next);
      if (outcome.kind === 'NEW_STAMP') {
        setStandParaValorar(outcome.stand);
      }
      if (outcome.kind === 'CHALLENGE_REQUIRED') {
        setRetoPendiente({ stand: outcome.stand, opciones: outcome.opciones });
      }
      if (next) {
        // Las tres vías a la vez (Spec 06): texto en pantalla, vibración y lector de pantalla.
        AccessibilityInfo.announceForAccessibility(next.announcement);
        void playHaptic(next.haptic);
      }
      // Sello nuevo (Spec 13, US-13.7) y logros del estand conseguidos con él (Spec 12, US-12.5).
      if (outcome.kind === 'NEW_STAMP') {
        anunciarSelloConseguido(bus, systemClock);
        anunciarLogrosConseguidos(bus, systemClock, outcome.logros);
        // Aviso flotante del sello y de cada logro (Spec 17, US-17.5).
        anunciarRecompensas(bus, systemClock, recompensasDeSello(outcome.stand, outcome.logros));
      }
      // Spec 17: logros de una sala escaneada. Se suben con la sincronización de gamificación.
      if (outcome.kind === 'ZONE_VISITED' && outcome.logros.length > 0) {
        sincronizar();
        anunciarLogrosConseguidos(bus, systemClock, outcome.logros);
        anunciarRecompensas(bus, systemClock, recompensasDeLogros(outcome.logros));
      }
    } catch {
      if (mounted.current) setError('No se pudo guardar el sello. Inténtalo de nuevo.');
    } finally {
      if (mounted.current) setScanning(false);
    }
  }, [deps, userId, eventoId, scanning, bus, sincronizar]);

  const cancel = useCallback(() => {
    void reader.cancel();
  }, [reader]);

  const clearResult = useCallback(() => setResult(null), []);
  const cerrarValoracion = useCallback(() => setStandParaValorar(null), []);
  const cerrarReto = useCallback(() => setRetoPendiente(null), []);

  return {
    /** Solo un asistente con evento activo puede sellar. */
    canUse: player !== null,
    scanning,
    result,
    error,
    scan,
    cancel,
    clearResult,
    standParaValorar,
    cerrarValoracion,
    /** Reto que hay que superar para el sello del último estand escaneado (Spec 13). */
    retoPendiente,
    cerrarReto,
  };
}
