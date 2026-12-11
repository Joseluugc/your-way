/**
 * Sincronización de la gamificación con Supabase (Spec 14a, US-14a.2 y US-14a.3). Sube los
 * sellos (Spec 12: el premio de salida los cuenta en el servidor) y las valoraciones: sube `stand_ratings` y `event_ratings` pendientes, baja la media de cada
 * estand del evento activo a `ranking_cache` y, en el móvil del ADMIN organizador, las
 * valoraciones de su evento. También sube los intentos de reto cerrados (Spec 13), que no se bajan,
 * y los logros conseguidos (Spec 12, US-12.5): los sube cualquier móvil (el del STAFF de la puerta
 * guarda los logros de sala de quien entra) y cada miembro baja los suyos del evento activo.
 * Las demás tablas de gamificación se añadirán en sus tareas.
 *
 * TypeScript puro: los adaptadores (SQLite, Supabase, sesión) se inyectan.
 */
import type { PerfilActivo } from '../auth/authTypes.ts';
import { eventoActivoDe, type EstadoEvento } from '../eventos/eventoActivo.ts';
import type {
  ClockPort,
  GamificationRepositoryPort,
  RatingsRemotePort,
  SyncableGamificationTable,
  UploadResult,
} from './ports.ts';
import type { UUID } from './types.ts';

/** Evento cuyos datos se bajan y si quien sincroniza es su organizador. */
export interface SyncGamificationContext {
  /** `null`: sin evento activo, no se baja nada. */
  eventoId: UUID | null;
  /** ADMIN organizador del evento: baja también las `event_ratings`. */
  esOrganizador: boolean;
  /** Miembro del evento: baja sus logros conseguidos. `null` para el ADMIN, que no es miembro. */
  userId: UUID | null;
  /** STAFF activo puede subir los logros de sala conseguidos por asistentes en su móvil. */
  rolEvento: 'ATTENDEE' | 'VIP' | 'STAFF' | 'EXHIBITOR' | null;
}

export interface SyncGamificationDeps {
  repository: Pick<
    GamificationRepositoryPort,
    | 'listPendingStamps'
    | 'listPendingRatings'
    | 'listPendingEventRatings'
    | 'listPendingRetoIntentos'
    | 'markSynced'
    | 'replaceRankingCache'
    | 'insertDownloadedEventRatings'
    | 'listPendingAchievements'
    | 'insertDownloadedUserAchievements'
    | 'insertDownloadedUserStamps'
  >;
  remote: RatingsRemotePort;
  clock: ClockPort;
  /** Sesión de Supabase utilizable (Spec 08). Sin sesión no se llama al servidor. */
  ensureSession: () => Promise<boolean>;
  /** Aviso por cada fila descartada (por defecto, `console.warn`). */
  warn?: (message: string) => void;
}

export interface SyncGamificationResult {
  /** No había sesión: no se subió ni se bajó nada. */
  sinSesion: boolean;
  /** Filas confirmadas por el servidor (incluidas las que ya existían). */
  subidas: number;
  /** Filas rechazadas por RLS o por un CHECK: quedan marcadas y no se reintentan. */
  descartadas: number;
  /** Se reemplazó `ranking_cache` del evento activo. */
  rankingActualizado: boolean;
}

/**
 * Contexto de sincronización a partir del perfil: un `USER` baja el ranking de su evento; un
 * `ADMIN` (que no es miembro de su evento) el de su evento activo, que sale de los eventos locales.
 */
export function contextoSyncGamification(
  perfil: PerfilActivo | null,
  eventos: readonly (EstadoEvento & { id: string; organizador_id: string | null })[],
): SyncGamificationContext {
  if (!perfil) return { eventoId: null, esOrganizador: false, userId: null, rolEvento: null };
  if (perfil.rol === 'ADMIN') {
    const activo = eventoActivoDe(eventos, perfil.id);
    return {
      eventoId: activo?.id ?? null,
      esOrganizador: activo !== null,
      userId: null,
      rolEvento: null,
    };
  }
  const eventoId = perfil.evento?.id ?? null;
  return {
    eventoId,
    esOrganizador: false,
    userId: eventoId === null ? null : perfil.id,
    rolEvento: perfil.evento?.rol ?? null,
  };
}

/**
 * Crea la función de sincronización. Solo hay una ejecución a la vez: si se pide otra mientras
 * corre, se repite al terminar con el último contexto pedido (mismo patrón que `syncEventos`).
 * Si algo falla, el error se propaga y las filas no confirmadas siguen con `synced = 0`.
 */
export function createSyncGamification(
  deps: SyncGamificationDeps,
): (context: SyncGamificationContext) => Promise<SyncGamificationResult> {
  const warn = deps.warn ?? ((message: string) => console.warn(message));
  let running: Promise<SyncGamificationResult> | null = null;
  let rerun = false;
  let ultimoContexto: SyncGamificationContext = {
    eventoId: null,
    esOrganizador: false,
    userId: null,
    rolEvento: null,
  };

  async function ejecutarUnaVez(context: SyncGamificationContext): Promise<SyncGamificationResult> {
    const resultado: SyncGamificationResult = {
      sinSesion: false,
      subidas: 0,
      descartadas: 0,
      rankingActualizado: false,
    };
    if (!(await deps.ensureSession())) {
      return { ...resultado, sinSesion: true };
    }

    const { eventoId, esOrganizador, userId } = context;
    if (eventoId === null) return resultado;

    // Pull primero para que un rechazo RLS o un fallo de red al subir no deje el dispositivo sin
    // el pasaporte remoto de la cuenta recién autenticada.
    if (userId !== null) {
      // Spec 17: los sellos propios también, para que el pasaporte case con los logros.
      await deps.repository.insertDownloadedUserStamps(
        await deps.remote.downloadUserStamps(userId, eventoId),
      );
      // Incluye los logros de sala que guardó el móvil del STAFF al registrar la entrada.
      await deps.repository.insertDownloadedUserAchievements(
        await deps.remote.downloadUserAchievements(userId, eventoId),
      );
    }

    const ranking = await deps.remote.downloadStandRanking(eventoId);
    await deps.repository.replaceRankingCache(eventoId, ranking, deps.clock.now().toISOString());
    resultado.rankingActualizado = true;

    if (esOrganizador) {
      await deps.repository.insertDownloadedEventRatings(
        await deps.remote.downloadEventRatings(eventoId),
      );
    }

    // Solo se suben cambios pertenecientes a la cuenta/evento activo. Pendientes de otra cuenta
    // permanecen aislados en SQLite y no provocan rechazos RLS bajo la sesión nueva.
    const sellos = (await deps.repository.listPendingStamps()).filter(
      (row) => row.user_id === userId && row.evento_id === eventoId,
    );
    if (sellos.length > 0) {
      await aplicarSubida('user_stamps', await deps.remote.uploadUserStamps(sellos), resultado);
    }
    const standRatings = (await deps.repository.listPendingRatings()).filter(
      (row) => row.user_id === userId && row.evento_id === eventoId,
    );
    if (standRatings.length > 0) {
      await aplicarSubida(
        'stand_ratings',
        await deps.remote.uploadStandRatings(
          standRatings.map(({ evento_id: _eventoId, ...rating }) => rating),
        ),
        resultado,
      );
    }
    const eventRatings = (await deps.repository.listPendingEventRatings()).filter(
      (row) => row.user_id === userId && row.evento_id === eventoId,
    );
    if (eventRatings.length > 0) {
      await aplicarSubida('event_ratings', await deps.remote.uploadEventRatings(eventRatings), resultado);
    }
    const intentos = (await deps.repository.listPendingRetoIntentos()).filter(
      (row) => row.user_id === userId && row.evento_id === eventoId,
    );
    if (intentos.length > 0) {
      await aplicarSubida('reto_intentos', await deps.remote.uploadRetoIntentos(intentos), resultado);
    }
    const logros = (await deps.repository.listPendingAchievements()).filter(
      (row) =>
        row.evento_id === eventoId &&
        (row.user_id === userId || context.rolEvento === 'STAFF'),
    );
    if (logros.length > 0) {
      await aplicarSubida('user_achievements', await deps.remote.uploadUserAchievements(logros), resultado);
    }

    return resultado;
  }

  async function aplicarSubida(
    table: Extract<
      SyncableGamificationTable,
      'user_stamps' | 'stand_ratings' | 'event_ratings' | 'reto_intentos' | 'user_achievements'
    >,
    upload: UploadResult,
    resultado: SyncGamificationResult,
  ): Promise<void> {
    for (const { id, code } of upload.discarded) {
      const fila =
        table === 'user_stamps'
          ? `Sello ${id} de ${table} rechazado`
          : table === 'reto_intentos'
            ? `Intento ${id} de ${table} rechazado`
            : table === 'user_achievements'
              ? `Logro ${id} de ${table} rechazado`
              : `Valoración ${id} de ${table} rechazada`;
      warn(`${fila} por el servidor (${code}); se descarta.`);
    }
    await deps.repository.markSynced(table, [
      ...upload.confirmed,
      ...upload.discarded.map((fila) => fila.id),
    ]);
    resultado.subidas += upload.confirmed.length;
    resultado.descartadas += upload.discarded.length;
  }

  return (context) => {
    ultimoContexto = context;
    if (running) {
      rerun = true;
      return running;
    }
    running = (async () => {
      try {
        let resultado: SyncGamificationResult;
        do {
          rerun = false;
          resultado = await ejecutarUnaVez(ultimoContexto);
        } while (rerun);
        return resultado;
      } finally {
        running = null;
      }
    })();
    return running;
  };
}
