import { useCallback, useRef, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { AVISO_SESION_CADUCADA } from '../domain/auth/sesion';
import { esCodigoValido, leerContenidoQr, normalizarCodigo } from '../domain/eventos/codigoEvento';
import {
  MENSAJE_CODIGO_INVALIDO,
  MENSAJE_ERROR_MEMBRESIA,
  MENSAJE_QR_AJENO,
  MENSAJE_SIN_RED_ABANDONAR,
  MENSAJE_SIN_RED_UNIRSE,
  mensajeResultadoUnion,
} from '../domain/eventos/membresia';
import { borrarCursorEventos } from '../database/eventQueries';
import { PulseraRepository } from '../database/PulseraRepository';
import { ensureSession } from '../lib/supabase';
import { useAuth } from '../providers/AuthProvider';
import { useSync } from '../providers/SyncProvider';
import { membresiaRemota } from '../sync/supabaseMembresia';
import { showMessage } from '../utils/dialogs';
import { useConexion } from './useConexion';

/**
 * Unirse a un evento con su código (Spec 09b, US-09b.2). Requiere red y sesión: sin ellas avisa
 * y no llama a Supabase; nada se encola. Mientras hay una unión en curso, las demás llamadas
 * se ignoran (un mismo QR detectado varias veces produce una sola llamada).
 *
 * No navega: al guardar el evento en el perfil, `Stack.Protected` (src/app/_layout.tsx) cierra
 * "Unirse" y abre las pestañas, que empiezan en la primera del rol (Resumen o Pasaporte).
 */
export function useMembresia() {
  const db = useSQLiteContext();
  const conectado = useConexion();
  const { perfil, actualizarEvento } = useAuth();
  const { requestSync } = useSync();
  const enCurso = useRef(false);
  const [uniendose, setUniendose] = useState(false);

  /** Devuelve `null` si se ha unido (y navega a sus pestañas) o el mensaje para el usuario. */
  const unirse = useCallback(
    async (texto: string): Promise<string | null> => {
      const codigo = normalizarCodigo(texto);
      if (!esCodigoValido(codigo)) return MENSAJE_CODIGO_INVALIDO;
      if (!conectado) return MENSAJE_SIN_RED_UNIRSE;
      if (enCurso.current) return null;

      enCurso.current = true;
      setUniendose(true);
      try {
        if (!(await ensureSession())) return AVISO_SESION_CADUCADA;

        const resultado = await membresiaRemota.unirse(codigo);
        if (resultado.resultado !== 'unido' && resultado.resultado !== 'ya_miembro') {
          return mensajeResultadoUnion(resultado);
        }

        // El evento recién visible puede ser anterior al cursor de bajada.
        await borrarCursorEventos(db);
        actualizarEvento({ id: resultado.eventoId, titulo: resultado.titulo, rol: resultado.rol });
        requestSync();
        showMessage('Unirse a un evento', mensajeResultadoUnion(resultado));
        return null;
      } catch (error) {
        console.warn('No se pudo unir al evento.', error);
        return MENSAJE_ERROR_MEMBRESIA;
      } finally {
        enCurso.current = false;
        setUniendose(false);
      }
    },
    [conectado, actualizarEvento, db, requestSync],
  );

  /** Como `unirse`, con el contenido de un QR. Un QR ajeno no llama a Supabase. */
  const unirseConQr = useCallback(
    (contenido: string): Promise<string | null> => {
      const codigo = leerContenidoQr(contenido);
      return codigo === null ? Promise.resolve(MENSAJE_QR_AJENO) : unirse(codigo);
    },
    [unirse],
  );

  /**
   * Abandona el evento actual (Spec 09b, US-09b.4). Requiere red: sin ella avisa y no cambia
   * nada. Al quedar el perfil sin evento, `Stack.Protected` lleva a "Unirse a un evento".
   * Tras salir, libera la pulsera propia del evento (Spec 15, US-15.3): borrado lógico local
   * `pending` que sube `requestSync` (la RLS deja liberarla aunque ya no sea miembro).
   * Devuelve `null` si ha salido o el mensaje para el usuario.
   */
  const abandonar = useCallback(async (): Promise<string | null> => {
    if (!conectado) return MENSAJE_SIN_RED_ABANDONAR;
    try {
      if (!(await ensureSession())) return AVISO_SESION_CADUCADA;
      await membresiaRemota.abandonar();
    } catch (error) {
      console.warn('No se pudo abandonar el evento.', error);
      return MENSAJE_ERROR_MEMBRESIA;
    }
    if (perfil?.evento) {
      try {
        await new PulseraRepository(db).liberarPulserasPropias(
          perfil.id,
          perfil.evento.id,
          new Date().toISOString(),
        );
      } catch (error) {
        console.warn('No se pudo liberar la pulsera en el móvil.', error);
      }
    }
    actualizarEvento(null);
    requestSync();
    return null;
  }, [conectado, perfil, db, actualizarEvento, requestSync]);

  return { unirse, unirseConQr, abandonar, uniendose, conectado };
}
