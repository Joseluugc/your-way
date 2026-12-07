import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { DoorUserRepository } from '../database/DoorUserRepository';
import { PulseraRepository } from '../database/PulseraRepository';
import { readWristband, type DoorUser } from '../domain/b2b/doorAccess';
import { eventosDelPerfil } from '../domain/eventos/eventoActivo';
import { puedeGestionarEvento } from '../domain/eventos/permisosEvento';
import {
  MENSAJE_SIN_RED_PREMIO,
  describirConsulta,
  describirEntrega,
  mensajeLecturaSalida,
  type ConsultaPremio,
  type VistaPremio,
} from '../domain/gamification/premios';
import { useAuth } from '../providers/AuthProvider';
import { useNfcReader } from '../providers/NfcReaderProvider';
import { premiosRemotos } from '../sync/supabasePremios';
import { useConexion } from './useConexion';
import { useEventos } from './useEventos';

type Ocupado = 'leyendo' | 'consultando' | 'entregando' | null;

const ERROR_SERVIDOR = 'No se pudo contactar con el servidor. Inténtalo de nuevo.';

/**
 * Escaneo de salida (Spec 12, US-12.7): el `STAFF` lee la pulsera, ve el nombre (SQLite) y, con
 * conexión, el porcentaje y el premio que calcula el servidor (`consultar_premio`). «Entregar»
 * llama a `entregar_premio`, que impide dos entregas a la misma persona. Nada se encola.
 */
export function useSalidaPremio() {
  const database = useSQLiteContext();
  const { perfil } = useAuth();
  const { eventos } = useEventos();
  const { reader } = useNfcReader();
  const conectado = useConexion();
  const montado = useRef(true);

  const evento = eventosDelPerfil(eventos, perfil)[0] ?? null;
  const puedeUsar = evento !== null && puedeGestionarEvento(perfil, evento);
  const eventoId = evento?.id ?? null;

  const [persona, setPersona] = useState<DoorUser | null>(null);
  const [consulta, setConsulta] = useState<ConsultaPremio | null>(null);
  const [resultado, setResultado] = useState<VistaPremio | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<Ocupado>(null);

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  const lecturaDeps = useMemo(
    () => ({ reader, tags: new PulseraRepository(database), users: new DoorUserRepository(database) }),
    [reader, database],
  );

  const anunciar = (texto: string) => AccessibilityInfo.announceForAccessibility(texto);

  const consultar = useCallback(
    async (userId: string) => {
      if (!eventoId) return;
      if (!conectado) {
        setAviso(MENSAJE_SIN_RED_PREMIO);
        anunciar(MENSAJE_SIN_RED_PREMIO);
        return;
      }
      setOcupado('consultando');
      setAviso(null);
      try {
        const leida = await premiosRemotos.consultar(eventoId, userId);
        if (!montado.current) return;
        setConsulta(leida);
        const vista = describirConsulta(leida);
        anunciar(`${vista.titulo}. ${vista.detalle}`);
      } catch (error: unknown) {
        console.warn('No se pudo consultar el premio.', error);
        if (montado.current) setAviso(ERROR_SERVIDOR);
      } finally {
        if (montado.current) setOcupado(null);
      }
    },
    [conectado, eventoId],
  );

  const escanear = useCallback(async () => {
    if (!puedeUsar || !eventoId || ocupado) return;
    setOcupado('leyendo');
    setPersona(null);
    setConsulta(null);
    setResultado(null);
    setAviso(null);
    try {
      const lectura = await readWristband(lecturaDeps, eventoId);
      if (!montado.current) return;
      if (lectura.kind !== 'WRISTBAND') {
        const mensaje = mensajeLecturaSalida(lectura);
        setAviso(mensaje);
        if (mensaje) anunciar(mensaje);
        setOcupado(null);
        return;
      }
      setPersona(lectura.user);
      setOcupado(null);
      await consultar(lectura.user.id);
    } catch (error: unknown) {
      console.warn('No se pudo leer la pulsera de salida.', error);
      if (montado.current) {
        setAviso('No se pudo leer la pulsera. Inténtalo de nuevo.');
        setOcupado(null);
      }
    }
  }, [puedeUsar, eventoId, ocupado, lecturaDeps, consultar]);

  const entregar = useCallback(async () => {
    if (!persona || !eventoId || ocupado) return;
    if (!conectado) {
      setAviso(MENSAJE_SIN_RED_PREMIO);
      anunciar(MENSAJE_SIN_RED_PREMIO);
      return;
    }
    setOcupado('entregando');
    setAviso(null);
    try {
      const respuesta = await premiosRemotos.entregar(eventoId, persona.id);
      if (!montado.current) return;
      const vista = describirEntrega(respuesta);
      setResultado(vista);
      anunciar(`${vista.titulo}. ${vista.detalle}`);
    } catch (error: unknown) {
      console.warn('No se pudo entregar el premio.', error);
      if (montado.current) setAviso(ERROR_SERVIDOR);
    } finally {
      if (montado.current) setOcupado(null);
    }
  }, [persona, eventoId, ocupado, conectado]);

  const cancelar = useCallback(() => {
    void reader.cancel();
  }, [reader]);

  // Se puede entregar si el servidor dice que le corresponde un premio aún no entregado.
  const puedeEntregar =
    resultado === null &&
    consulta?.resultado === 'consulta' &&
    consulta.premio !== null &&
    consulta.entrega === null;

  return {
    puedeUsar,
    conectado,
    persona,
    vistaConsulta: consulta ? describirConsulta(consulta) : null,
    resultado,
    aviso,
    ocupado,
    puedeEntregar,
    escanear,
    reintentarConsulta: () => (persona ? void consultar(persona.id) : undefined),
    entregar,
    cancelar,
  };
}
