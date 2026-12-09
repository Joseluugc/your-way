import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { EtiquetaEstandRepository } from '../database/EtiquetaEstandRepository';
import { generateUuidV4 } from '../domain/map/manageStand';
import {
  asignarEtiquetaEstand,
  calcularEstadoEtiqueta,
  describirAsignacion,
  leerEtiquetaEstandNuevo,
  quitarEtiquetaEstand,
  type EstadoEtiquetaEstand,
  type RespuestaAsignacion,
  type ResultadoAsignacion,
  type TipoPunto,
} from '../domain/nfc/etiquetaEstand';
import type { NfcAvailability } from '../domain/nfc/nfcReader';
import { playHaptic } from '../lib/haptics';
import { systemClock } from '../lib/systemAdapters';
import { useNfcReader } from '../providers/NfcReaderProvider';
import { useSync } from '../providers/SyncProvider';

/** Disponibilidad del lector, lectura en curso y aviso del resultado (texto, vibración y anuncio). */
function useLectorEtiqueta(tipo: TipoPunto = 'STAND') {
  const { reader } = useNfcReader();
  const [disponibilidad, setDisponibilidad] = useState<NfcAvailability | 'CHECKING'>('CHECKING');
  const [leyendo, setLeyendo] = useState(false);
  const [respuesta, setRespuesta] = useState<RespuestaAsignacion | null>(null);
  const montado = useRef(true);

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

  const avisar = useCallback((nueva: RespuestaAsignacion) => {
    void playHaptic(nueva.haptic);
    AccessibilityInfo.announceForAccessibility(nueva.anuncio);
    if (montado.current) setRespuesta(nueva);
  }, []);

  /** Ejecuta una lectura (una a la vez) y avisa de su resultado; un error inesperado se avisa también. */
  const leer = useCallback(
    async (accion: () => Promise<ResultadoAsignacion>): Promise<ResultadoAsignacion | null> => {
      setLeyendo(true);
      setRespuesta(null);
      try {
        const resultado = await accion();
        avisar(describirAsignacion(resultado, tipo));
        return resultado;
      } catch (error) {
        console.warn('[Etiqueta de estand] No se pudo leer o guardar la etiqueta.', error);
        avisar({
          exito: false,
          haptic: 'error',
          icono: '✕',
          titulo: 'Etiqueta no asignada',
          mensaje: 'No se pudo guardar la etiqueta en el móvil. Vuelve a intentarlo.',
          anuncio: 'Etiqueta no asignada. No se pudo guardar la etiqueta en el móvil.',
        });
        return null;
      } finally {
        if (montado.current) setLeyendo(false);
      }
    },
    [avisar, tipo],
  );

  return { reader, disponibilidad, leyendo, respuesta, avisar, leer, setRespuesta };
}

/**
 * Pegatina NFC de un estand (Spec 16, US-16.1 y US-16.2) o de una sala (Spec 17, `tipo` `SALA`):
 * estado leído del `nfc_tags` local, asignar leyendo la pegatina y quitar, sin red. Tras cada
 * cambio se pide una sincronización. Se relee al montar y tras cada sincronización de pulseras y
 * pegatinas.
 */
export function useEtiquetaEstand(eventoId: string, standId: string, tipo: TipoPunto = 'STAND') {
  const db = useSQLiteContext();
  const { requestSync, pulserasSyncedAt } = useSync();
  const repositorio = useMemo(() => new EtiquetaEstandRepository(db, tipo), [db, tipo]);
  const [estado, setEstado] = useState<EstadoEtiquetaEstand | null>(null);
  const { reader, disponibilidad, leyendo, respuesta, avisar, leer: leerConAviso } = useLectorEtiqueta(tipo);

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

  const recargar = useCallback(async () => {
    const leido = await leer();
    if (leido) setEstado(leido);
  }, [leer]);

  const asignar = useCallback(async () => {
    if (leyendo) return;
    const resultado = await leerConAviso(() =>
      asignarEtiquetaEstand(
        { reader, repositorio, now: systemClock.now, newId: generateUuidV4 },
        { eventoId, standId, tipo },
      ),
    );
    if (resultado?.resultado === 'ASIGNADA') requestSync();
    await recargar();
  }, [leyendo, leerConAviso, reader, repositorio, eventoId, standId, tipo, requestSync, recargar]);

  const quitar = useCallback(async () => {
    try {
      if (await quitarEtiquetaEstand(repositorio, standId, systemClock.now)) {
        avisar({
          exito: true,
          haptic: 'success',
          icono: '✓',
          titulo: 'Etiqueta quitada',
          mensaje: `${tipo === 'SALA' ? 'La sala' : 'El estand'} ya no tiene pegatina. Se confirmará con el servidor cuando haya conexión.`,
          anuncio: `Etiqueta quitada. ${tipo === 'SALA' ? 'La sala' : 'El estand'} ya no tiene pegatina.`,
        });
        requestSync();
      }
    } catch (error) {
      console.warn('[Etiqueta de estand] No se pudo quitar la etiqueta.', error);
    } finally {
      await recargar();
    }
  }, [repositorio, standId, tipo, avisar, requestSync, recargar]);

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

/**
 * Pegatina de un estand que aún no está guardado (Spec 16): solo se lee y se comprueba con el
 * `nfc_tags` local; la guarda el formulario después de crear el estand
 * (`guardarEtiquetaEstandNuevo`). `uid` y `onCambiar` son el estado del borrador.
 */
export function useEtiquetaEstandNuevo(eventoId: string, onCambiar: (uid: string | null) => void) {
  const db = useSQLiteContext();
  const repositorio = useMemo(() => new EtiquetaEstandRepository(db), [db]);
  const { reader, disponibilidad, leyendo, respuesta, leer, setRespuesta } = useLectorEtiqueta();

  const asignar = useCallback(async () => {
    if (leyendo) return;
    const resultado = await leer(() => leerEtiquetaEstandNuevo({ reader, repositorio }, eventoId));
    if (resultado?.resultado === 'LEIDA') onCambiar(resultado.uid);
  }, [leyendo, leer, reader, repositorio, eventoId, onCambiar]);

  const quitar = useCallback(() => {
    setRespuesta(null);
    onCambiar(null);
  }, [onCambiar, setRespuesta]);

  return { disponibilidad, leyendo, respuesta, asignar, quitar, cancelar: () => reader.cancel() };
}
