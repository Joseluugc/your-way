import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { PulseraRepository } from '../database/PulseraRepository';
import type { NfcAvailability } from '../domain/nfc/nfcReader';
import {
  calcularEstadoPulsera,
  describirDesvinculacion,
  describirVinculacion,
  vincularPulsera,
  type EstadoPulsera,
  type RespuestaVinculacion,
} from '../domain/nfc/vincularPulsera';
import { generateUuidV4 } from '../domain/map/manageStand';
import { playHaptic } from '../lib/haptics';
import { systemClock } from '../lib/systemAdapters';
import { useAuth } from '../providers/AuthProvider';
import { useNfcReader } from '../providers/NfcReaderProvider';
import { useSync } from '../providers/SyncProvider';

/**
 * Estado de la pulsera propia en el evento activo (Spec 15), leído del `nfc_tags` local. Se
 * relee al enfocar la pantalla y tras cada subida de pulseras. `null` mientras carga o sin evento.
 */
export function useEstadoPulsera() {
  const db = useSQLiteContext();
  const { perfil } = useAuth();
  const { pulserasSyncedAt } = useSync();
  const repositorio = useMemo(() => new PulseraRepository(db), [db]);
  const userId = perfil?.id ?? null;
  const eventoId = perfil?.evento?.id ?? null;
  const [estado, setEstado] = useState<EstadoPulsera | null>(null);

  /** Lee el estado de SQLite sin tocar el estado de React; `null` sin evento o si falla. */
  const leer = useCallback(async (): Promise<EstadoPulsera | null> => {
    if (!userId || !eventoId) return null;
    try {
      const [activa, ultima] = await Promise.all([
        repositorio.pulseraActiva(userId, eventoId),
        repositorio.ultimaPulsera(userId, eventoId),
      ]);
      return calcularEstadoPulsera(activa, ultima);
    } catch (error) {
      console.warn('[Pulsera] No se pudo leer la pulsera local.', error);
      return null;
    }
  }, [repositorio, userId, eventoId]);

  const recargar = useCallback(async () => {
    const leido = await leer();
    if (leido) setEstado(leido);
  }, [leer]);

  useFocusEffect(
    useCallback(() => {
      let activo = true;
      void leer().then((leido) => {
        if (activo && leido) setEstado(leido);
      });
      return () => {
        activo = false;
      };
    }, [leer]),
  );

  // Tras cada subida de pulseras (pendiente → confirmada o rechazada).
  useEffect(() => {
    if (!pulserasSyncedAt) return;
    let activo = true;
    void leer().then((leido) => {
      if (activo && leido) setEstado(leido);
    });
    return () => {
      activo = false;
    };
  }, [pulserasSyncedAt, leer]);

  return { estado: userId && eventoId ? estado : null, recargar, repositorio };
}

/**
 * «Mi pulsera» (Spec 15, US-15.1 a US-15.2): disponibilidad del NFC, estado de la pulsera,
 * vinculación y desvinculación sin red. Tras cada cambio se pide una sincronización, que sube la
 * fila pendiente si hay conexión.
 */
export function useMiPulsera() {
  const { perfil } = useAuth();
  const { reader } = useNfcReader();
  const { requestSync } = useSync();
  const { estado, recargar, repositorio } = useEstadoPulsera();
  const [disponibilidad, setDisponibilidad] = useState<NfcAvailability | 'CHECKING'>('CHECKING');
  const [vinculando, setVinculando] = useState(false);
  const [desvinculando, setDesvinculando] = useState(false);
  const [respuesta, setRespuesta] = useState<RespuestaVinculacion | null>(null);
  const montado = useRef(true);

  const comprobarNfc = useCallback(async () => {
    const valor = await reader.getAvailability();
    if (montado.current) setDisponibilidad(valor);
  }, [reader]);

  useEffect(() => {
    montado.current = true;
    void comprobarNfc();
    // Al volver de los ajustes de NFC se comprueba otra vez.
    const suscripcion = AppState.addEventListener('change', (estadoApp) => {
      if (estadoApp === 'active') void comprobarNfc();
    });
    return () => {
      montado.current = false;
      suscripcion.remove();
      void reader.cancel();
    };
  }, [reader, comprobarNfc]);

  const vincular = useCallback(async () => {
    if (!perfil?.evento || vinculando) return;
    setVinculando(true);
    setRespuesta(null);
    try {
      const resultado = await vincularPulsera({
        reader,
        repositorio,
        perfil: { userId: perfil.id, eventoId: perfil.evento.id },
        now: systemClock.now,
        newId: generateUuidV4,
      });
      const nueva = describirVinculacion(resultado);
      void playHaptic(nueva.haptic);
      AccessibilityInfo.announceForAccessibility(nueva.anuncio);
      if (montado.current) setRespuesta(nueva);
      if (resultado.resultado === 'VINCULADA') requestSync();
    } catch (error) {
      console.warn('[Pulsera] No se pudo guardar la vinculación.', error);
      const fallo: RespuestaVinculacion = {
        exito: false,
        haptic: 'error',
        icono: '✕',
        titulo: 'Pulsera no vinculada',
        mensaje: 'No se pudo guardar la vinculación en el móvil. Vuelve a intentarlo.',
        anuncio: 'Pulsera no vinculada. No se pudo guardar la vinculación en el móvil.',
      };
      void playHaptic(fallo.haptic);
      AccessibilityInfo.announceForAccessibility(fallo.anuncio);
      if (montado.current) setRespuesta(fallo);
    } finally {
      if (montado.current) setVinculando(false);
      await recargar();
    }
  }, [perfil, vinculando, reader, repositorio, requestSync, recargar]);

  /**
   * Libera la pulsera activa en SQLite (borrado lógico `pending`), sin red ni NFC; `syncPulseras`
   * sube la liberación cuando hay conexión.
   */
  const desvincular = useCallback(async () => {
    if (!perfil?.evento || vinculando || desvinculando) return;
    const uid = estado?.estado === 'VINCULADA' || estado?.estado === 'PENDIENTE' ? estado.uid : null;
    if (!uid) return;
    setDesvinculando(true);
    setRespuesta(null);
    try {
      await repositorio.liberarPulserasPropias(perfil.id, perfil.evento.id, systemClock.now().toISOString());
      const nueva = describirDesvinculacion(uid);
      void playHaptic(nueva.haptic);
      AccessibilityInfo.announceForAccessibility(nueva.anuncio);
      if (montado.current) setRespuesta(nueva);
      requestSync();
    } catch (error) {
      console.warn('[Pulsera] No se pudo desvincular la pulsera.', error);
      const fallo: RespuestaVinculacion = {
        exito: false,
        haptic: 'error',
        icono: '✕',
        titulo: 'Pulsera no desvinculada',
        mensaje: 'No se pudo guardar el cambio en el móvil. Vuelve a intentarlo.',
        anuncio: 'Pulsera no desvinculada. No se pudo guardar el cambio en el móvil.',
      };
      void playHaptic(fallo.haptic);
      AccessibilityInfo.announceForAccessibility(fallo.anuncio);
      if (montado.current) setRespuesta(fallo);
    } finally {
      if (montado.current) setDesvinculando(false);
      await recargar();
    }
  }, [perfil, vinculando, desvinculando, estado, repositorio, requestSync, recargar]);

  return {
    estado,
    disponibilidad,
    vinculando,
    desvinculando,
    respuesta,
    vincular,
    desvincular,
    cancelar: () => reader.cancel(),
    abrirAjustesNfc: () => reader.openSettings(),
  };
}
