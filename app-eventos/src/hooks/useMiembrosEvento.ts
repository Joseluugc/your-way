import { useCallback, useEffect, useState } from 'react';
import type { RolEvento } from '../domain/auth/authTypes';
import { MENSAJE_ERROR_MEMBRESIA, type MiembroEvento } from '../domain/eventos/membresia';
import { membresiaRemota } from '../sync/supabaseMembresia';
import { useConexion } from './useConexion';

/** Respuesta de una carga; `clave` identifica qué petición la produjo. */
interface Carga {
  clave: string;
  miembros: MiembroEvento[];
  error: string | null;
}

/**
 * Miembros del evento que organiza el ADMIN y cambio de rol (Spec 09b, US-09b.3). Solo con red:
 * la lista no se guarda en SQLite. Se carga al tener conexión, al cambiar de evento y al
 * reintentar. `cargando` se deriva de si la última respuesta es de la petición actual.
 */
export function useMiembrosEvento(eventoId: string | null) {
  const conectado = useConexion();
  const [intento, setIntento] = useState(0);
  const [carga, setCarga] = useState<Carga | null>(null);

  const clave = eventoId && conectado ? `${eventoId}#${intento}` : null;

  useEffect(() => {
    if (!clave || !eventoId) return;
    let activo = true;

    membresiaRemota
      .listarMiembros(eventoId)
      .then((miembros) => {
        if (activo) setCarga({ clave, miembros, error: null });
      })
      .catch((error: unknown) => {
        console.warn('No se pudieron cargar los miembros del evento.', error);
        if (activo) setCarga({ clave, miembros: [], error: MENSAJE_ERROR_MEMBRESIA });
      });

    return () => {
      activo = false;
    };
  }, [clave, eventoId]);

  const recargar = useCallback(() => setIntento((actual) => actual + 1), []);

  /** Devuelve `null` si se cambió o el mensaje de error. */
  const cambiarRol = useCallback(
    async (userId: string, rol: RolEvento): Promise<string | null> => {
      if (!eventoId) return MENSAJE_ERROR_MEMBRESIA;
      try {
        await membresiaRemota.cambiarRol(eventoId, userId, rol);
      } catch (error) {
        console.warn('No se pudo cambiar el rol del miembro.', error);
        return MENSAJE_ERROR_MEMBRESIA;
      }
      setCarga((actual) =>
        actual && {
          ...actual,
          miembros: actual.miembros.map((miembro) => (miembro.userId === userId ? { ...miembro, rol } : miembro)),
        },
      );
      return null;
    },
    [eventoId],
  );

  const actual = carga !== null && carga.clave === clave ? carga : null;
  return {
    conectado,
    miembros: actual?.miembros ?? [],
    cargando: clave !== null && actual === null,
    error: actual?.error ?? null,
    recargar,
    cambiarRol,
  };
}
