import { useCallback, useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import type { RolEvento } from '../domain/auth/authTypes';
import { MENSAJE_ERROR_MEMBRESIA, type MiembroEvento } from '../domain/eventos/membresia';
import { membresiaRemota } from '../sync/supabaseMembresia';
import { cacheActiveMemberCount, getCachedActiveMemberCount } from '../database/eventMemberCountCache';
import { useConexion } from './useConexion';

/** Respuesta de una carga; `clave` identifica qué petición la produjo. */
interface Carga {
  clave: string;
  miembros: MiembroEvento[];
  error: string | null;
}

interface RecuentoCache {
  eventoId: string;
  miembrosActivos: number;
}

/**
 * La lista y los cambios de rol requieren red. En SQLite solo se conserva el último recuento
 * activo para que el dashboard siga mostrando el aforo ocupado sin conexión.
 */
export function useMiembrosEvento(eventoId: string | null, refreshToken?: string | null) {
  const db = useSQLiteContext();
  const conectado = useConexion();
  const [intento, setIntento] = useState(0);
  const [carga, setCarga] = useState<Carga | null>(null);
  const [recuentoCache, setRecuentoCache] = useState<RecuentoCache | null>(null);
  const miembrosActivosCache =
    recuentoCache?.eventoId === eventoId ? recuentoCache.miembrosActivos : null;

  const clave = eventoId && conectado ? `${eventoId}#${intento}#${refreshToken ?? ''}` : null;

  useEffect(() => {
    if (!eventoId) return;
    let activo = true;
    void getCachedActiveMemberCount(db, eventoId)
      .then((count) => {
        if (activo) {
          setRecuentoCache(count === null ? null : { eventoId, miembrosActivos: count });
        }
      })
      .catch((error: unknown) => {
        console.warn('No se pudo leer el recuento local de miembros.', error);
      });
    return () => {
      activo = false;
    };
  }, [db, eventoId]);

  useEffect(() => {
    if (!clave || !eventoId) return;
    let activo = true;

    membresiaRemota
      .listarMiembros(eventoId)
      .then(async (miembros) => {
        await cacheActiveMemberCount(db, eventoId, miembros.length);
        if (activo) {
          setRecuentoCache({ eventoId, miembrosActivos: miembros.length });
          setCarga({ clave, miembros, error: null });
        }
      })
      .catch((error: unknown) => {
        console.warn('No se pudieron cargar los miembros del evento.', error);
        if (activo) setCarga({ clave, miembros: [], error: MENSAJE_ERROR_MEMBRESIA });
      });

    return () => {
      activo = false;
    };
  }, [clave, db, eventoId]);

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
    miembrosActivosCache,
    cargando: clave !== null && actual === null,
    error: actual?.error ?? null,
    recargar,
    cambiarRol,
  };
}
