import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as Linking from 'expo-linking';
import { useSQLiteContext } from 'expo-sqlite';
import { LeadRepository, type ContactoGuardado } from '../database/LeadRepository';
import { PulseraRepository } from '../database/PulseraRepository';
import {
  describeLeadScan,
  processLeadScan,
  type LeadScanDependencies,
  type LeadScanView,
} from '../domain/b2b/leadScan';
import { esLinkedinValido } from '../domain/b2b/contacto';
import { generateUuidV4 } from '../domain/map/manageStand';
import { playHaptic } from '../lib/haptics';
import { systemClock } from '../lib/systemAdapters';
import { useAuth } from '../providers/AuthProvider';
import { useNfcReader } from '../providers/NfcReaderProvider';
import { useSync } from '../providers/SyncProvider';

/**
 * Lectura networking (Spec 15, US-15.4): lee la pulsera de otra persona del evento y guarda su
 * contacto en SQLite, sin red. Tras un contacto nuevo pide una sincronización, que lo sube y trae
 * sus datos si hay conexión.
 *
 * Lista de contactos (US-15.5): los leads activos del evento leídos de SQLite, así que funciona
 * sin conexión. Se relee al enfocar la pantalla, tras cada lectura y tras cada sincronización de
 * contactos. El LinkedIn se abre fuera de la app solo si pasa `esLinkedinValido`.
 */
export function useContactos() {
  const database = useSQLiteContext();
  const { perfil } = useAuth();
  const { reader } = useNfcReader();
  const { requestSync, contactosSyncedAt, contactosDescartados } = useSync();
  const montado = useRef(true);

  const userId = perfil?.evento ? perfil.id : null;
  const eventoId = perfil?.evento?.id ?? null;

  const [leyendo, setLeyendo] = useState(false);
  const [resultado, setResultado] = useState<LeadScanView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [contactos, setContactos] = useState<ContactoGuardado[]>([]);

  const leads = useMemo(() => new LeadRepository(database), [database]);
  const deps = useMemo<LeadScanDependencies>(
    () => ({
      reader,
      etiquetas: new PulseraRepository(database),
      leads,
      now: systemClock.now,
      newId: generateUuidV4,
    }),
    [reader, database, leads],
  );

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      void reader.cancel();
    };
  }, [reader]);

  /** Lee la lista de SQLite sin tocar el estado de React; `null` sin evento o si falla. */
  const leer = useCallback(async (): Promise<ContactoGuardado[] | null> => {
    if (!userId || !eventoId) return null;
    try {
      return await leads.contactosDelEvento(eventoId, userId);
    } catch (fallo) {
      console.warn('[Contactos] No se pudo leer la lista local.', fallo);
      return null;
    }
  }, [leads, userId, eventoId]);

  const recargar = useCallback(async () => {
    const lista = await leer();
    if (lista && montado.current) setContactos(lista);
  }, [leer]);

  useFocusEffect(
    useCallback(() => {
      void recargar();
    }, [recargar]),
  );

  // Tras cada sincronización de contactos (subida, bajada y datos de contacto).
  useEffect(() => {
    if (!contactosSyncedAt) return;
    let activo = true;
    void leer().then((lista) => {
      if (activo && lista) setContactos(lista);
    });
    return () => {
      activo = false;
    };
  }, [contactosSyncedAt, leer]);

  const leerPulsera = useCallback(async () => {
    if (!userId || !eventoId || leyendo) return;
    setLeyendo(true);
    setError(null);
    setResultado(null);
    try {
      const outcome = await processLeadScan(deps, { userId, eventoId });
      // Ya está en SQLite: se sube en cuanto haya red y la lista se actualiza al terminar.
      if (outcome.kind === 'NEW_CONTACT') requestSync();
      const vista = describeLeadScan(outcome);
      if (vista) {
        // Las tres vías a la vez (Spec 06): texto en pantalla, vibración y lector de pantalla.
        AccessibilityInfo.announceForAccessibility(vista.announcement);
        void playHaptic(vista.haptic);
      }
      if (montado.current) setResultado(vista);
    } catch (fallo) {
      console.warn('[Contactos] No se pudo guardar el contacto.', fallo);
      if (montado.current) setError('No se pudo guardar el contacto. Inténtalo de nuevo.');
    } finally {
      if (montado.current) setLeyendo(false);
      await recargar();
    }
  }, [deps, userId, eventoId, leyendo, requestSync, recargar]);

  const cancelar = useCallback(() => {
    void reader.cancel();
  }, [reader]);

  const limpiarResultado = useCallback(() => setResultado(null), []);

  const abrirLinkedin = useCallback(async (url: string) => {
    if (!esLinkedinValido(url)) return;
    try {
      await Linking.openURL(url.trim());
    } catch (fallo) {
      console.warn('[Contactos] No se pudo abrir el LinkedIn.', fallo);
      if (montado.current) setError('No se pudo abrir el enlace de LinkedIn.');
    }
  }, []);

  return {
    /** Solo un miembro con evento activo guarda contactos (el ADMIN no es miembro). */
    puedeUsar: userId !== null && perfil?.rol !== 'ADMIN',
    leyendo,
    resultado,
    error,
    contactos,
    /** La última sincronización descartó contactos que el servidor no pudo verificar. */
    huboDescartados: contactosDescartados > 0,
    leerPulsera,
    cancelar,
    limpiarResultado,
    abrirLinkedin,
  };
}
