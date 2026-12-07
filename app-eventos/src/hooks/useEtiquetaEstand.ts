import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { EtiquetaEstandRepository } from '../database/EtiquetaEstandRepository';
import { generateUuidV4 } from '../domain/map/manageStand';
import {
  asignarEtiquetaEstand,
  calcularEstadoEtiqueta,
  describirAsignacion,
  quitarEtiquetaEstand,
  type EstadoEtiquetaEstand,
  type RespuestaAsignacion,
} from '../domain/nfc/etiquetaEstand';
import type { NfcAvailability } from '../domain/nfc/nfcReader';
import { playHaptic } from '../lib/haptics';
import { systemClock } from '../lib/systemAdapters';
import { useNfcReader } from '../providers/NfcReaderProvider';
import { useSync } from '../providers/SyncProvider';

/**
 * Pegatina NFC de un estand (Spec 16, US-16.1 y US-16.2): estado leído del `nfc_tags` local,
 * asignar leyendo la pegatina y quitar, sin red. Tras cada cambio se pide una sincronización.
 * Se relee al montar y tras cada sincronización de pulseras y pegatinas.
 */
export function useEtiquetaEstand(eventoId: string, standId: string) {
  const db = useSQLiteContext();
  const { reader } = useNfcReader();
  const { requestSync, pulserasSyncedAt } = useSync();
  const repositorio = useMemo(() => new EtiquetaEstandRepository(db), [db]);
  const [estado, setEstado] = useState<EstadoEtiquetaEstand | null>(null);
  const [disponibilidad, setDisponibilidad] = useState<NfcAvailability | 'CHECKING'>('CHECKING');
  const [leyendo, setLeyendo] = useState(false);
  const [respuesta, setRespuesta] = useState<RespuestaAsignacion | null>(null);
  const montado = useRef(true);

  /** Lee el estado de SQLite sin tocar el estado de React; `null` si falla. */
  const leer = useCallback(async (): Promise<EstadoEtiquetaEstand | null> => {
    try {
      const [activa, ultima] = await Promise.all([
        repositorio.etiquetaActiva(standId),
        repositorio.ultimaEtiqueta(standId),
      ]);
      return calcularEstadoEtiqueta(activa, ultima);
    } catch (error) {
      console.warn('[Etiqueta de estand] No se pudo leer la etiqueta local.', error);
      return null;
    }
  }, [repositorio, standId]);

  const recargar = useCallback(async () => {
    const leido = await leer();
    if (leido && montado.current) setEstado(leido);
  }, [leer]);

  useEffect(() => {
    montado.current = true;
    void reader.getAvailability().then((valor) => {
      if (montado.current) setDisponibilidad(valor);
    });
    return () => {
      montado.current = false;
      void reader.cancel();
    };
  }, [reader]);

  // Al montar y tras cada sincronización: pendiente → confirmada o rechazada, o cambiada desde
  // otro móvil. El componente se monta de nuevo (`key`) al cambiar de estand.
  useEffect(() => {
    let activo = true;
    void leer().then((leido) => {
      if (activo && leido) setEstado(leido);
    });
    return () => {
      activo = false;
    };
  }, [pulserasSyncedAt, leer]);

  const avisar = useCallback((nueva: RespuestaAsignacion) => {
    void playHaptic(nueva.haptic);
    AccessibilityInfo.announceForAccessibility(nueva.anuncio);
    if (montado.current) setRespuesta(nueva);
  }, []);

  const asignar = useCallback(async () => {
    if (leyendo) return;
    setLeyendo(true);
    setRespuesta(null);
    try {
      const resultado = await asignarEtiquetaEstand(
        { reader, repositorio, now: systemClock.now, newId: generateUuidV4 },
        { eventoId, standId },
      );
      avisar(describirAsignacion(resultado));
      if (resultado.resultado === 'ASIGNADA') requestSync();
    } catch (error) {
      console.warn('[Etiqueta de estand] No se pudo guardar la asignación.', error);
      avisar({
        exito: false,
        haptic: 'error',
        icono: '✕',
        titulo: 'Etiqueta no asignada',
        mensaje: 'No se pudo guardar la etiqueta en el móvil. Vuelve a intentarlo.',
        anuncio: 'Etiqueta no asignada. No se pudo guardar la etiqueta en el móvil.',
      });
    } finally {
      if (montado.current) setLeyendo(false);
      await recargar();
    }
  }, [leyendo, reader, repositorio, eventoId, standId, avisar, requestSync, recargar]);

  const quitar = useCallback(async () => {
    try {
      if (await quitarEtiquetaEstand(repositorio, standId, systemClock.now)) {
        avisar({
          exito: true,
          haptic: 'success',
          icono: '✓',
          titulo: 'Etiqueta quitada',
          mensaje: 'El estand ya no tiene pegatina. Se confirmará con el servidor cuando haya conexión.',
          anuncio: 'Etiqueta quitada. El estand ya no tiene pegatina.',
        });
        requestSync();
      }
    } catch (error) {
      console.warn('[Etiqueta de estand] No se pudo quitar la etiqueta.', error);
    } finally {
      await recargar();
    }
  }, [repositorio, standId, avisar, requestSync, recargar]);

  return {
    estado,
    disponibilidad,
    leyendo,
    respuesta,
    asignar,
    quitar,
    cancelar: () => reader.cancel(),
  };
}
