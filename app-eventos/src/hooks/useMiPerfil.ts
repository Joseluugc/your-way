import { useCallback, useEffect, useState } from 'react';
import {
  limpiarDatosPerfil,
  validarDatosPerfil,
  type DatosPerfil,
  type MiPerfil,
} from '../domain/auth/perfilUsuario';
import { useAuth } from '../providers/AuthProvider';
import { supabasePerfil } from '../sync/supabasePerfil';
import { useConexion } from './useConexion';

export const MENSAJE_SIN_RED_PERFIL = 'Necesitas conexión para ver y cambiar tus datos.';
const MENSAJE_ERROR_LEER = 'No se pudieron cargar tus datos.';
const MENSAJE_ERROR_GUARDAR = 'No se pudieron guardar tus datos. Inténtalo de nuevo.';

/**
 * Perfil propio para la pestaña «Perfil». Se lee y se guarda con red (`mi_perfil()` y UPDATE de
 * la propia fila); no se encola. Al guardar, el nombre nuevo pasa al perfil del dispositivo para
 * que el saludo del pasaporte lo muestre sin red.
 */
export function useMiPerfil() {
  const conectado = useConexion();
  const { actualizarNombre } = useAuth();
  const [perfil, setPerfil] = useState<MiPerfil | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!conectado) return;
    let activo = true;
    supabasePerfil
      .leer()
      .then((leido) => {
        if (!activo) return;
        setPerfil(leido);
        setError(null);
      })
      .catch((fallo: unknown) => {
        console.warn('[Perfil] No se pudo leer el perfil.', fallo);
        if (activo) setError(MENSAJE_ERROR_LEER);
      });
    return () => {
      activo = false;
    };
  }, [conectado, intento]);

  const recargar = useCallback(() => setIntento((actual) => actual + 1), []);

  /** Devuelve `null` si se guardó o el mensaje de error. */
  const guardar = useCallback(
    async (datos: DatosPerfil, compartirContacto: boolean): Promise<string | null> => {
      const invalido = validarDatosPerfil(datos);
      if (invalido) return invalido;
      if (!conectado) return MENSAJE_SIN_RED_PERFIL;
      const limpios = limpiarDatosPerfil(datos);
      setGuardando(true);
      try {
        await supabasePerfil.guardar(limpios, compartirContacto);
      } catch (fallo) {
        console.warn('[Perfil] No se pudo guardar el perfil.', fallo);
        return MENSAJE_ERROR_GUARDAR;
      } finally {
        setGuardando(false);
      }
      setPerfil((actual) =>
        actual && {
          ...actual,
          nombre: limpios.nombre,
          apellidos: limpios.apellidos,
          telefono: limpios.telefono,
          compartirContacto,
        },
      );
      actualizarNombre(limpios.nombre);
      return null;
    },
    [conectado, actualizarNombre],
  );

  return { conectado, perfil, error, cargando: conectado && perfil === null && error === null, guardando, recargar, guardar };
}
