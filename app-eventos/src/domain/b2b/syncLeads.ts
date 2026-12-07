/**
 * Sincronización de los contactos B2B (leads) con Supabase (Spec 15, US-15.4 y US-15.5).
 * TypeScript puro: no depende de React Native ni de Expo.
 *
 * En este orden:
 * 1. Sube los leads `pending` de quien escanea (`INSERT … ON CONFLICT (id) DO NOTHING`, sin
 *    `created_at` ni `updated_at`, que fija el servidor). La RLS de la 0018 (`lead_valido`)
 *    comprueba que la pulsera leída era la del escaneado y que ambos son miembros.
 * 2. Baja los leads propios del evento activo, de forma incremental con el cursor
 *    `leads:<evento_id>` de `local_sync_state`.
 * 3. Pide a la RPC `contactos_de_mis_leads(evento_id)` el nombre y los apellidos de cada contacto
 *    y, si esa persona lo comparte, su empresa, su LinkedIn, su correo y su teléfono, y los guarda
 *    en las columnas `contacto_*`.
 */

import {
  bajarPorPaginas,
  faltaEsquemaRemoto,
  faltaRpcRemota,
  scopeLeads,
  type CursorBajada,
  type ErrorRemotoSync,
  type PaginaRemota,
} from '../sync/cursorBajada.ts';

/** Lead pendiente de subir, tal y como está en el `leads` local. */
export interface LeadLocal {
  id: string;
  /** Puede faltar en los leads anteriores a la Spec 15: el servidor los rechaza con 23514. */
  eventoId: string | null;
  scannerUserId: string;
  scannedUserId: string;
  /** UID normalizado de la pulsera leída. */
  tagUid: string | null;
  scannedAt: string;
}

/** Lead propio tal y como llega del servidor. */
export interface LeadRemoto {
  id: string;
  eventoId: string;
  scannerUserId: string;
  scannedUserId: string;
  /** Solo falta en los leads borrados anteriores a la migración 0018. */
  tagUid: string | null;
  scannedAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/**
 * Datos de contacto de una persona escaneada, según `contactos_de_mis_leads`. El nombre y los
 * apellidos llegan siempre; la empresa, el LinkedIn, el correo y el teléfono, solo si esa persona
 * tiene `compartir_contacto` (0020).
 */
export interface ContactoRemoto {
  scannedUserId: string;
  nombre: string;
  apellidos: string | null;
  empresa: string | null;
  linkedinUrl: string | null;
  email: string | null;
  telefono: string | null;
}

/** Lo implementa `LeadRepository`. */
export interface LeadSyncLocalPort {
  /** Leads activos `pending` que escaneó `userId`, de cualquier evento, del más antiguo al más nuevo. */
  pendientes(userId: string): Promise<LeadLocal[]>;
  marcarSincronizado(id: string): Promise<void>;
  /** El servidor nunca lo aceptará: borrado lógico y `synced`. */
  descartar(id: string, ahora: string): Promise<void>;
  cursorGuardado(scope: string): Promise<string | null>;
  /**
   * En una transacción: aplica la página (no pisa filas `pending`; un lead activo remoto retira
   * el local de la misma pareja con otro id) y guarda el cursor.
   */
  aplicarLeadsRemotos(filas: LeadRemoto[], scope: string, cursor: string, ahora: string): Promise<void>;
  /** Rellena `contacto_*` de los leads de `scannerUserId` en el evento. Devuelve cuántos ha tocado. */
  guardarContactos(
    eventoId: string,
    scannerUserId: string,
    contactos: ContactoRemoto[],
    ahora: string,
  ): Promise<number>;
}

/** Lo implementa `sync/supabaseLeadsRemote.ts`. Devuelven el error, no lo lanzan. */
export interface LeadRemotePort {
  /** `INSERT … ON CONFLICT (id) DO NOTHING`. */
  insertar(lead: LeadLocal): Promise<ErrorRemotoSync | null>;
  /** Leads propios del evento posteriores a `desde`, ordenados por `(updated_at, id)`. */
  paginaDelEvento(
    eventoId: string,
    desde: CursorBajada | null,
    limite: number,
  ): Promise<PaginaRemota<LeadRemoto>>;
  /** `contactos_de_mis_leads(evento_id)`. */
  contactos(
    eventoId: string,
  ): Promise<{ contactos: ContactoRemoto[]; error: null } | { contactos: null; error: ErrorRemotoSync }>;
}

export interface SyncLeadsDeps {
  local: LeadSyncLocalPort;
  remote: LeadRemotePort;
  now: () => Date;
  limite?: number;
}

export interface ResultadoSyncLeads {
  subidos: number;
  /** Rechazados por la RLS (42501) o un CHECK (23514): borrados en local. */
  descartados: number;
  /** Siguen `pending` (red, FK u otro error). */
  pendientes: number;
  bajados: number;
  /** Leads cuyos datos de contacto se han actualizado. */
  contactos: number;
  /** Partes omitidas porque el servidor aún no tiene la tabla, la columna o la RPC. */
  omitido: { bajada: boolean; contactos: boolean };
}

const DESCARTABLES = new Set(['42501', '23514']);

/** Qué hacer con un lead cuya subida devolvió `error`. */
export function decisionSubidaLead(error: ErrorRemotoSync): 'SINCRONIZADO' | 'DESCARTAR' | 'REINTENTAR' {
  // El servidor ya tiene ese contacto (misma pareja y evento): la bajada trae su fila.
  if (error.code === '23505') return 'SINCRONIZADO';
  if (error.code && DESCARTABLES.has(error.code)) return 'DESCARTAR';
  return 'REINTENTAR';
}

/**
 * Sube los leads pendientes de `userId` y, si hay evento activo, baja los del evento y sus
 * datos de contacto. Sin red, la subida se detiene y no se intenta lo demás; un error en la
 * bajada o en la RPC se lanza (los leads ya subidos quedan confirmados).
 */
export async function syncLeads(
  userId: string,
  eventoId: string | null,
  deps: SyncLeadsDeps,
): Promise<ResultadoSyncLeads> {
  const resultado: ResultadoSyncLeads = {
    subidos: 0,
    descartados: 0,
    pendientes: 0,
    bajados: 0,
    contactos: 0,
    omitido: { bajada: false, contactos: false },
  };

  let sinRed = false;
  for (const lead of await deps.local.pendientes(userId)) {
    const error = await deps.remote.insertar(lead);
    const decision = error ? decisionSubidaLead(error) : 'SINCRONIZADO';
    if (decision === 'SINCRONIZADO') {
      await deps.local.marcarSincronizado(lead.id);
      resultado.subidos += 1;
    } else if (decision === 'DESCARTAR') {
      console.warn('[Contactos] Lead rechazado por el servidor; se descarta.', error);
      await deps.local.descartar(lead.id, deps.now().toISOString());
      resultado.descartados += 1;
    } else if (!error?.code) {
      sinRed = true;
      break; // Sin red: el resto tampoco subiría.
    }
  }
  resultado.pendientes = (await deps.local.pendientes(userId)).length;
  if (sinRed || !eventoId) return resultado;

  const scope = scopeLeads(eventoId);
  const bajada = await bajarPorPaginas({
    cursor: await deps.local.cursorGuardado(scope),
    limite: deps.limite ?? 1000,
    pagina: (desde, limite) => deps.remote.paginaDelEvento(eventoId, desde, limite),
    aplicar: (filas, cursor) =>
      deps.local.aplicarLeadsRemotos(filas, scope, cursor, deps.now().toISOString()),
  });
  resultado.bajados = bajada.filas;
  if (bajada.error && faltaEsquemaRemoto(bajada.error.code)) {
    resultado.omitido.bajada = true;
  } else if (bajada.error) {
    throw new Error(`No se pudieron bajar los contactos: ${bajada.error.message}`);
  }

  const respuesta = await deps.remote.contactos(eventoId);
  if (respuesta.error) {
    if (faltaRpcRemota(respuesta.error.code)) {
      resultado.omitido.contactos = true;
      return resultado;
    }
    throw new Error(`No se pudieron leer los datos de los contactos: ${respuesta.error.message}`);
  }
  resultado.contactos = await deps.local.guardarContactos(
    eventoId,
    userId,
    respuesta.contactos,
    deps.now().toISOString(),
  );
  return resultado;
}
