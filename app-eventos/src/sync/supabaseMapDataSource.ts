import type { AccessLog, MapAreaPoint, Stand, UserRole, Zone } from '../domain/map/mapTypes';
import { validarAreaSala } from '../domain/map/areaSala';
import { horaAccesoUtc } from '../domain/b2b/accessLog';
import type {
  MapRemoteDataSource,
  MapSyncUser,
  MiembrosDeEvento,
  RemoteMapSnapshot,
} from '../domain/map/syncMapAndOccupancy';
import {
  columnasDeReto,
  retoDesdeColumnas,
  type RetoSincronizable,
} from '../domain/retos/sincronizacion';
import type { LogroSincronizable } from '../domain/gamification/logrosEvento';
import type { TramoSincronizable } from '../domain/gamification/premios';
import { ensureSession, supabase } from '../lib/supabase';

const PAGE_SIZE = 500;
const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USER_ROLES: readonly UserRole[] = ['ATTENDEE', 'VIP', 'STAFF', 'EXHIBITOR'];

export class SupabaseMapDataSource implements MapRemoteDataSource {
  async fetchSnapshot(): Promise<RemoteMapSnapshot> {
    await requireSession();
    const [standRows, zoneRows, accessLogRows, standRetos, logros, tramos, miembros] = await Promise.all([
      fetchTableRows(
        'stands',
        'id, name, owner_id, map_x, map_y, evento_id, zone_id, creado_por, deleted_at',
      ),
      fetchTableRows(
        'zones',
        'id, name, max_capacity, current_capacity, required_role, evento_id, map_x, map_y, area_json, creado_por, deleted_at',
      ),
      fetchTableRows('access_logs', 'id, zone_id, action, timestamp'),
      fetchStandRetos(),
      fetchLogros(),
      fetchTramos(),
      fetchMiembrosGestionados(),
    ]);
    const stands = standRows.map(parseStand);
    const accessLogs = accessLogRows.map(parseAccessLog);
    const userIds = [
      ...new Set([
        ...stands.flatMap((stand) => (stand.owner_id ? [stand.owner_id] : [])),
        ...accessLogs.flatMap((accessLog) => (accessLog.user_id ? [accessLog.user_id] : [])),
      ]),
    ];

    return {
      stands,
      zones: zoneRows.map(parseZone),
      access_logs: accessLogs,
      users: await fetchReferencedUsers(userIds),
      ...(standRetos === undefined ? {} : { stand_retos: standRetos }),
      ...(logros === undefined ? {} : { event_achievements: logros }),
      ...(tramos === undefined ? {} : { prize_tiers: tramos }),
      ...(miembros === undefined ? {} : { miembros_gestionados: miembros }),
    };
  }

  /**
   * Spec 12 (TASK-44): primero los quitados y después el resto, uno a uno, para que la unicidad
   * remota `(evento_id, porcentaje_minimo)` de los activos no rechace un cambio válido. Un tramo
   * que repite el porcentaje de otro activo en el servidor (`23505`, lo creó otro móvil) se
   * devuelve como rechazado y sigue `PENDING`. No envía `updated_at`: lo fija el trigger.
   */
  async upsertTramos(tramos: readonly TramoSincronizable[]): Promise<readonly string[]> {
    if (tramos.length === 0) return [];
    await requireSession();
    const fila = ({ id, evento_id, porcentaje_minimo, premio, deleted_at }: TramoSincronizable) => ({
      id,
      evento_id,
      porcentaje_minimo,
      premio,
      deleted_at,
    });
    const quitados = tramos.filter((tramo) => tramo.deleted_at !== null);
    if (quitados.length > 0) {
      const { error } = await supabase.from('prize_tiers').upsert(quitados.map(fila), { onConflict: 'id' });
      if (error) throw new Error(`No se pudieron sincronizar los tramos de premio: ${error.message}`);
    }
    const rechazados: string[] = [];
    for (const tramo of tramos.filter((t) => t.deleted_at === null)) {
      const { error } = await supabase.from('prize_tiers').upsert(fila(tramo), { onConflict: 'id' });
      if (error?.code === '23505') {
        console.warn(`Otro tramo del servidor ya usa el ${tramo.porcentaje_minimo} %: el tramo local sigue pendiente.`);
        rechazados.push(tramo.id);
      } else if (error) {
        throw new Error(`No se pudieron sincronizar los tramos de premio: ${error.message}`);
      }
    }
    return rechazados;
  }

  /** Spec 12: upsert por `id`. No envía `updated_at`: lo fija el trigger del servidor. */
  async upsertLogros(logros: readonly LogroSincronizable[]): Promise<void> {
    if (logros.length === 0) return;
    await requireSession();
    const rows = logros.map(({ id, evento_id, stand_id, zone_id, nombre, descripcion, deleted_at }) => ({
      id,
      evento_id,
      stand_id,
      zone_id,
      nombre,
      descripcion,
      deleted_at,
    }));
    const { error } = await supabase.from('event_achievements').upsert(rows, { onConflict: 'id' });
    if (error) {
      throw new Error(`No se pudieron sincronizar los logros pendientes: ${error.message}`);
    }
  }

  /**
   * Spec 13: upsert por `id`. No envía `creado_por`, `created_at` ni `updated_at`: los fija el
   * servidor (el trigger también corrige `evento_id` a partir del stand).
   */
  async upsertRetos(retos: readonly RetoSincronizable[]): Promise<void> {
    if (retos.length === 0) return;
    await requireSession();
    const rows = retos.map(({ reto, eventoId, deletedAt }) => {
      const columnas = columnasDeReto(reto);
      return {
        id: reto.id,
        evento_id: eventoId,
        stand_id: reto.standId,
        tipo: columnas.tipo,
        preguntas_json: columnas.preguntas,
        aciertos_minimos: columnas.aciertos_minimos,
        segundos_por_pregunta: columnas.segundos_por_pregunta,
        minijuego_id: columnas.minijuego_id,
        puntuacion_minima: columnas.puntuacion_minima,
        limite_segundos: columnas.limite_segundos,
        deleted_at: deletedAt,
      };
    });
    const { error } = await supabase.from('stand_retos').upsert(rows, { onConflict: 'id' });
    if (error) {
      throw new Error(`No se pudieron sincronizar los retos pendientes: ${error.message}`);
    }
  }

  async upsertStands(stands: readonly Stand[]): Promise<void> {
    if (stands.length === 0) {
      return;
    }
    await requireSession();
    const { data: existingRows, error: lookupError } = await supabase
      .from('stands')
      .select('id')
      .in('id', stands.map(({ id }) => id));
    if (lookupError) {
      throw new Error(`No se pudieron consultar los estands pendientes: ${lookupError.message}`);
    }

    const existingIds = new Set((existingRows ?? []).map(({ id }) => id));
    const existingStands = stands.filter(({ id }) => existingIds.has(id));
    const newStands = stands.filter(({ id }) => !existingIds.has(id));

    for (const stand of existingStands) {
      const { error, data } = await supabase
        .from('stands')
        .update({
          name: stand.name,
          owner_id: stand.owner_id,
          map_x: stand.map_x,
          map_y: stand.map_y,
          evento_id: stand.evento_id,
          zone_id: stand.zone_id,
        })
        .eq('id', stand.id)
        .select('id');
      if (error) {
        throw new Error(`No se pudieron sincronizar los estands pendientes: ${error.message}`);
      }
      if (!data?.some(({ id }) => id === stand.id)) {
        throw new Error(`No se pudo actualizar el estand ${stand.id}: no existe o no tienes permiso.`);
      }
    }

    if (newStands.length > 0) {
      const rows = newStands.map(({ id, name, owner_id, map_x, map_y, evento_id, zone_id, creado_por }) => ({
        id,
        name,
        owner_id,
        map_x,
        map_y,
        evento_id,
        zone_id,
        ...(creado_por ? { creado_por } : {}),
      }));
      const { error } = await supabase.from('stands').insert(rows);
      if (error) {
        throw new Error(`No se pudieron sincronizar los estands pendientes: ${error.message}`);
      }
    }
  }

  async upsertZones(zones: readonly Zone[]): Promise<void> {
    if (zones.length === 0) return;
    await requireSession();
    const rows = zones.map((zone) => {
      if (zone.area) {
        const areaError = validarAreaSala(zone.area);
        if (areaError) {
          throw new Error(`No se puede sincronizar «${zone.name}»: ${areaError}`);
        }
      }
      return {
        id: zone.id,
        name: zone.name,
        max_capacity: zone.max_capacity,
        required_role: zone.required_role,
        evento_id: zone.evento_id,
        map_x: zone.map_x,
        map_y: zone.map_y,
        area_json: zone.area ?? null,
      };
    });
    const { error } = await supabase.from('zones').upsert(rows, { onConflict: 'id' });
    if (error) {
      throw new Error(`No se pudieron sincronizar las salas pendientes: ${error.message}`);
    }
  }

  deleteStand(standId: string): Promise<string> {
    return this.callDeleteRpc('borrar_stand', { p_stand_id: standId });
  }

  deleteZone(zoneId: string): Promise<string> {
    return this.callDeleteRpc('borrar_sala', { p_zone_id: zoneId });
  }

  private async callDeleteRpc(
    functionName: 'borrar_stand' | 'borrar_sala',
    parameters: { p_stand_id: string } | { p_zone_id: string },
  ): Promise<string> {
    await requireSession();
    const { data, error } = await supabase.rpc(functionName, parameters);
    if (error) {
      throw new Error(`No se pudo borrar el elemento del mapa: ${error.message}`);
    }
    if (!isRecord(data) || typeof data.resultado !== 'string') {
      throw new Error('La respuesta de borrado del mapa no tiene el formato esperado.');
    }
    if (data.resultado !== 'borrado') {
      const message =
        data.resultado === 'evento_abierto'
          ? 'No se puede borrar con el evento abierto.'
          : data.resultado === 'no_autorizado'
            ? 'No tienes permiso para borrar este elemento.'
            : data.resultado === 'no_existe'
              ? 'El elemento del mapa ya no existe.'
              : `No se pudo borrar el elemento del mapa (${data.resultado}).`;
      throw new Error(message);
    }
    if (typeof data.deleted_at !== 'string' || !Number.isFinite(Date.parse(data.deleted_at))) {
      throw new Error('La respuesta de borrado no incluye una fecha válida.');
    }
    return data.deleted_at;
  }
}

/**
 * Salvaguarda: sin sesión se lanza en vez de seguir. Si `upsertStands` no hiciera nada en silencio,
 * `syncMapAndOccupancy` marcaría los estands como sincronizados. `useMapData` comprueba la sesión
 * antes y, sin ella, no llama a este adaptador.
 */
async function requireSession(): Promise<void> {
  if (!(await ensureSession())) {
    throw new Error('No hay sesión de Supabase: inicia sesión para sincronizar el mapa.');
  }
}

async function fetchTableRows(table: string, columns: string): Promise<unknown[]> {
  const rows: unknown[] = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      throw new Error(`No se pudo sincronizar la tabla ${table}: ${error.message}`);
    }

    const page: unknown = data;
    if (!Array.isArray(page)) {
      throw new Error(`La respuesta remota de ${table} no tiene el formato esperado.`);
    }
    rows.push(...page);
    if (page.length < PAGE_SIZE) {
      return rows;
    }
  }
}

/** PostgREST o Postgres: la tabla no existe (migración 0013 aún sin aplicar). */
const TABLA_INEXISTENTE = new Set(['PGRST205', '42P01']);

const STAND_RETOS_COLUMNS = `id, evento_id, stand_id, tipo, preguntas_json, aciertos_minimos,
  segundos_por_pregunta, minijuego_id, puntuacion_minima, limite_segundos, creado_por,
  created_at, updated_at, deleted_at`;

/**
 * Retos visibles para quien sincroniza (Spec 13). Devuelve `undefined` si el servidor aún no tiene
 * `stand_retos`, para que el resto del mapa se siga sincronizando. Una fila inválida (por ejemplo,
 * de una versión futura de la app) se omite con un aviso en vez de abortar la sincronización.
 */
async function fetchStandRetos(): Promise<RetoSincronizable[] | undefined> {
  const retos: RetoSincronizable[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('stand_retos')
      .select(STAND_RETOS_COLUMNS)
      .order('id', { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      if (TABLA_INEXISTENTE.has(error.code)) {
        console.warn('stand_retos no existe en el servidor: se omiten los retos (migración 0013).');
        return undefined;
      }
      throw new Error(`No se pudo sincronizar la tabla stand_retos: ${error.message}`);
    }
    const page: unknown = data;
    if (!Array.isArray(page)) {
      throw new Error('La respuesta remota de stand_retos no tiene el formato esperado.');
    }
    for (const row of page) {
      const reto = parseStandReto(row);
      if (reto) retos.push(reto);
      else console.warn('Se omite un reto remoto con datos inválidos.');
    }
    if (page.length < PAGE_SIZE) return retos;
  }
}

/**
 * Logros visibles para quien sincroniza (Spec 12). `undefined` si el servidor aún no tiene
 * `event_achievements` (migración 0014). Una fila inválida se omite con un aviso.
 */
async function fetchLogros(): Promise<LogroSincronizable[] | undefined> {
  const logros: LogroSincronizable[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('event_achievements')
      .select('id, evento_id, stand_id, zone_id, nombre, descripcion, updated_at, deleted_at')
      .order('id', { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      if (TABLA_INEXISTENTE.has(error.code)) {
        console.warn('event_achievements no existe en el servidor: se omiten los logros (migración 0014).');
        return undefined;
      }
      throw new Error(`No se pudo sincronizar la tabla event_achievements: ${error.message}`);
    }
    const page: unknown = data;
    if (!Array.isArray(page)) {
      throw new Error('La respuesta remota de event_achievements no tiene el formato esperado.');
    }
    for (const row of page) {
      const logro = parseLogro(row);
      if (logro) logros.push(logro);
      else console.warn('Se omite un logro remoto con datos inválidos.');
    }
    if (page.length < PAGE_SIZE) return logros;
  }
}

/**
 * Tramos de premio visibles para quien sincroniza (Spec 12, TASK-44). `undefined` si el servidor
 * aún no tiene `prize_tiers` (migración 0016). Una fila inválida se omite con un aviso.
 */
async function fetchTramos(): Promise<TramoSincronizable[] | undefined> {
  const tramos: TramoSincronizable[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from('prize_tiers')
      .select('id, evento_id, porcentaje_minimo, premio, updated_at, deleted_at')
      .order('id', { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      if (TABLA_INEXISTENTE.has(error.code)) {
        console.warn('prize_tiers no existe en el servidor: se omiten los tramos de premio (migración 0016).');
        return undefined;
      }
      throw new Error(`No se pudo sincronizar la tabla prize_tiers: ${error.message}`);
    }
    const page: unknown = data;
    if (!Array.isArray(page)) {
      throw new Error('La respuesta remota de prize_tiers no tiene el formato esperado.');
    }
    for (const row of page) {
      const tramo = parseTramo(row);
      if (tramo) tramos.push(tramo);
      else console.warn('Se omite un tramo de premio remoto con datos inválidos.');
    }
    if (page.length < PAGE_SIZE) return tramos;
  }
}

function parseTramo(value: unknown): TramoSincronizable | null {
  if (
    !isRecord(value) ||
    !isUuid(value.id) ||
    !isUuid(value.evento_id) ||
    typeof value.porcentaje_minimo !== 'number' ||
    !Number.isInteger(value.porcentaje_minimo) ||
    value.porcentaje_minimo < 0 ||
    value.porcentaje_minimo > 100 ||
    typeof value.premio !== 'string' ||
    value.premio.trim().length === 0 ||
    typeof value.updated_at !== 'string' ||
    !isNullableTimestamp(value.updated_at) ||
    !isNullableTimestamp(value.deleted_at)
  ) {
    return null;
  }
  return {
    id: value.id,
    evento_id: value.evento_id,
    porcentaje_minimo: value.porcentaje_minimo,
    premio: value.premio,
    updated_at: value.updated_at,
    deleted_at: value.deleted_at,
  };
}

function parseLogro(value: unknown): LogroSincronizable | null {
  if (
    !isRecord(value) ||
    !isUuid(value.id) ||
    !isUuid(value.evento_id) ||
    !isNullableUuid(value.stand_id) ||
    !isNullableUuid(value.zone_id) ||
    (value.stand_id === null) === (value.zone_id === null) ||
    typeof value.nombre !== 'string' ||
    !isNullableString(value.descripcion) ||
    typeof value.updated_at !== 'string' ||
    !isNullableTimestamp(value.updated_at) ||
    !isNullableTimestamp(value.deleted_at)
  ) {
    return null;
  }
  return {
    id: value.id,
    evento_id: value.evento_id,
    stand_id: value.stand_id,
    zone_id: value.zone_id,
    nombre: value.nombre,
    descripcion: value.descripcion,
    updated_at: value.updated_at,
    deleted_at: value.deleted_at,
  };
}

function parseStandReto(value: unknown): RetoSincronizable | null {
  if (
    !isRecord(value) ||
    !isUuid(value.id) ||
    !isUuid(value.evento_id) ||
    !isUuid(value.stand_id) ||
    typeof value.tipo !== 'string' ||
    !isNullableInteger(value.aciertos_minimos) ||
    !isNullableInteger(value.segundos_por_pregunta) ||
    !isNullableString(value.minijuego_id) ||
    !isNullableInteger(value.puntuacion_minima) ||
    !isNullableInteger(value.limite_segundos) ||
    !isNullableUuid(value.creado_por) ||
    typeof value.created_at !== 'string' ||
    typeof value.updated_at !== 'string' ||
    !isNullableTimestamp(value.created_at) ||
    !isNullableTimestamp(value.updated_at) ||
    !isNullableTimestamp(value.deleted_at)
  ) {
    return null;
  }
  const reto = retoDesdeColumnas({
    id: value.id,
    stand_id: value.stand_id,
    tipo: value.tipo,
    preguntas: value.preguntas_json,
    aciertos_minimos: value.aciertos_minimos,
    segundos_por_pregunta: value.segundos_por_pregunta,
    minijuego_id: value.minijuego_id,
    puntuacion_minima: value.puntuacion_minima,
    limite_segundos: value.limite_segundos,
  });
  if (reto === null) return null;
  return {
    reto,
    eventoId: value.evento_id,
    creadoPor: value.creado_por,
    createdAt: value.created_at,
    updatedAt: value.updated_at,
    deletedAt: value.deleted_at,
  };
}

/**
 * Usuarios relacionados con el plano. Spec 09b: `users.role` ya es el rol global (ADMIN/USER);
 * el `role` local es el rol del usuario en su evento (`evento_miembros.rol`). Si no es miembro
 * de un evento visible para quien sincroniza (la RLS no devuelve la fila), se guarda ATTENDEE.
 */
async function fetchReferencedUsers(ids: string[]): Promise<MapSyncUser[]> {
  const users: MapSyncUser[] = [];

  for (let offset = 0; offset < ids.length; offset += PAGE_SIZE) {
    const pageIds = ids.slice(offset, offset + PAGE_SIZE);
    const [usersResult, membersResult] = await Promise.all([
      supabase.from('users').select('id, name, email, created_at').in('id', pageIds),
      supabase.from('evento_miembros').select('user_id, rol, evento_id').in('user_id', pageIds).is('deleted_at', null),
    ]);
    if (usersResult.error) {
      throw new Error(`No se pudieron sincronizar los usuarios relacionados: ${usersResult.error.message}`);
    }
    if (membersResult.error) {
      throw new Error(`No se pudo sincronizar el rol de los usuarios: ${membersResult.error.message}`);
    }

    const rows: unknown = usersResult.data;
    const memberRows: unknown = membersResult.data;
    if (!Array.isArray(rows) || !Array.isArray(memberRows)) {
      throw new Error('La respuesta remota de usuarios no tiene el formato esperado.');
    }
    const memberByUser = new Map(memberRows.map(parseMember));
    users.push(...rows.map((row) => parseMapUser(row, memberByUser)));
  }

  return users;
}

const RPC_INEXISTENTE = new Set(['PGRST202', '42883']);

/**
 * Spec 15 (US-15.7): miembros activos de los eventos que gestiona quien sincroniza, con su rol,
 * por páginas (RPC `miembros_de_eventos_gestionados`, 0025). Un evento sin miembros llega con
 * `user_id` nulo para que conste como gestionado. Devuelve `undefined` si no gestiona ninguno o
 * el servidor aún no tiene la RPC, para que el resto del mapa se siga sincronizando.
 */
async function fetchMiembrosGestionados(): Promise<MiembrosDeEvento[] | undefined> {
  const porEvento = new Map<string, MapSyncUser[]>();
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .rpc('miembros_de_eventos_gestionados')
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      if (RPC_INEXISTENTE.has(error.code)) {
        console.warn('miembros_de_eventos_gestionados no existe en el servidor: se omiten (migración 0025).');
        return undefined;
      }
      throw new Error(`No se pudieron sincronizar los miembros del evento: ${error.message}`);
    }
    const page: unknown = data;
    if (!Array.isArray(page)) {
      throw new Error('La respuesta remota de miembros no tiene el formato esperado.');
    }
    for (const row of page) {
      const [eventoId, miembro] = parseMiembroGestionado(row);
      const miembros = porEvento.get(eventoId) ?? [];
      if (miembro) miembros.push(miembro);
      porEvento.set(eventoId, miembros);
    }
    if (page.length < PAGE_SIZE) break;
  }
  if (porEvento.size === 0) return undefined;
  return [...porEvento].map(([evento_id, miembros]) => ({ evento_id, miembros }));
}

function parseMiembroGestionado(value: unknown): [string, MapSyncUser | null] {
  if (!isRecord(value) || !isUuid(value.evento_id)) {
    throw new Error('La respuesta remota contiene un miembro de evento con datos inválidos.');
  }
  if (value.user_id === null) return [value.evento_id, null];
  if (
    !isUuid(value.user_id) ||
    typeof value.name !== 'string' ||
    typeof value.email !== 'string' ||
    !isUserRole(value.rol) ||
    value.rol === null ||
    !isNullableTimestamp(value.created_at)
  ) {
    throw new Error('La respuesta remota contiene un miembro de evento con datos inválidos.');
  }
  return [
    value.evento_id,
    {
      id: value.user_id,
      name: value.name,
      email: value.email,
      role: value.rol,
      created_at: value.created_at,
      evento_id: value.evento_id,
    },
  ];
}

function parseStand(value: unknown): Stand {
  if (
    !isRecord(value) ||
    !isUuid(value.id) ||
    typeof value.name !== 'string' ||
    !isNullableUuid(value.owner_id) ||
    typeof value.map_x !== 'number' ||
    !Number.isFinite(value.map_x) ||
    typeof value.map_y !== 'number' ||
    !Number.isFinite(value.map_y) ||
    !isUuid(value.evento_id) ||
    !isNullableUuid(value.zone_id) ||
    (value.creado_por !== undefined && !isNullableUuid(value.creado_por)) ||
    (value.deleted_at !== undefined && !isNullableTimestamp(value.deleted_at))
  ) {
    throw new Error('La respuesta remota contiene un estand con datos inválidos.');
  }

  return {
    id: value.id,
    name: value.name,
    owner_id: value.owner_id,
    map_x: value.map_x,
    map_y: value.map_y,
    evento_id: value.evento_id,
    zone_id: value.zone_id,
    creado_por: typeof value.creado_por === 'string' ? value.creado_por : null,
    deleted_at: typeof value.deleted_at === 'string' ? value.deleted_at : null,
    sync_status: 'SYNCED',
  };
}

function parseZone(value: unknown): Zone {
  if (
    !isRecord(value) ||
    !isUuid(value.id) ||
    typeof value.name !== 'string' ||
    typeof value.max_capacity !== 'number' ||
    !Number.isInteger(value.max_capacity) ||
    !isNullableInteger(value.current_capacity) ||
    !isUserRole(value.required_role) ||
    (value.evento_id !== undefined && value.evento_id !== null && !isUuid(value.evento_id)) ||
    (value.map_x !== undefined && value.map_x !== null &&
      (typeof value.map_x !== 'number' || !Number.isFinite(value.map_x))) ||
    (value.map_y !== undefined && value.map_y !== null &&
      (typeof value.map_y !== 'number' || !Number.isFinite(value.map_y))) ||
    (value.area_json !== undefined && !isArea(value.area_json)) ||
    (value.creado_por !== undefined && !isNullableUuid(value.creado_por)) ||
    (value.deleted_at !== undefined && !isNullableTimestamp(value.deleted_at))
  ) {
    throw new Error('La respuesta remota contiene una zona con datos inválidos.');
  }

  return {
    id: value.id,
    name: value.name,
    max_capacity: value.max_capacity,
    current_capacity: value.current_capacity,
    required_role: value.required_role,
    ...(typeof value.evento_id === 'string' ? { evento_id: value.evento_id } : {}),
    ...(typeof value.map_x === 'number' ? { map_x: value.map_x } : {}),
    ...(typeof value.map_y === 'number' ? { map_y: value.map_y } : {}),
    area: value.area_json === undefined ? null : parseArea(value.area_json),
    creado_por: typeof value.creado_por === 'string' ? value.creado_por : null,
    deleted_at: typeof value.deleted_at === 'string' ? value.deleted_at : null,
    sync_status: 'SYNCED',
  };
}

function parseAccessLog(value: unknown): AccessLog {
  if (
    !isRecord(value) ||
    !isUuid(value.id) ||
    (value.user_id !== undefined && !isNullableUuid(value.user_id)) ||
    !isNullableUuid(value.zone_id) ||
    (value.action !== 'ENTRY' && value.action !== 'EXIT') ||
    !isNullableTimestamp(value.timestamp)
  ) {
    throw new Error('La respuesta remota contiene un registro de acceso con datos inválidos.');
  }

  return {
    id: value.id,
    user_id: typeof value.user_id === 'string' ? value.user_id : null,
    zone_id: value.zone_id,
    action: value.action,
    timestamp: value.timestamp === null ? null : horaAccesoUtc(value.timestamp),
  };
}

interface MiembroEvento {
  role: UserRole;
  eventoId: string;
}

function parseMember(value: unknown): [string, MiembroEvento] {
  if (
    !isRecord(value) ||
    !isUuid(value.user_id) ||
    !isUserRole(value.rol) ||
    value.rol === null ||
    !isUuid(value.evento_id)
  ) {
    throw new Error('La respuesta remota contiene un miembro de evento con datos inválidos.');
  }
  return [value.user_id, { role: value.rol, eventoId: value.evento_id }];
}

function parseMapUser(value: unknown, memberByUser: ReadonlyMap<string, MiembroEvento>): MapSyncUser {
  if (
    !isRecord(value) ||
    !isUuid(value.id) ||
    typeof value.name !== 'string' ||
    typeof value.email !== 'string' ||
    !isNullableTimestamp(value.created_at)
  ) {
    throw new Error('La respuesta remota contiene un usuario relacionado con datos inválidos.');
  }

  const miembro = memberByUser.get(value.id);
  return {
    id: value.id,
    name: value.name,
    email: value.email,
    role: miembro?.role ?? 'ATTENDEE',
    created_at: value.created_at,
    evento_id: miembro?.eventoId ?? null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_V4_PATTERN.test(value);
}

function isNullableUuid(value: unknown): value is string | null {
  return value === null || isUuid(value);
}

function isNullableInteger(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isInteger(value));
}

function isNullableTimestamp(value: unknown): value is string | null {
  return (
    value === null ||
    (typeof value === 'string' && Number.isFinite(Date.parse(value)))
  );
}

function isArea(value: unknown): boolean {
  return value === null || (Array.isArray(value) && value.every(isAreaPoint));
}

function isAreaPoint(value: unknown): value is MapAreaPoint {
  return (
    isRecord(value) &&
    typeof value.x === 'number' &&
    Number.isFinite(value.x) &&
    typeof value.y === 'number' &&
    Number.isFinite(value.y)
  );
}

function parseArea(value: unknown): MapAreaPoint[] | null {
  if (value === null) return null;
  if (!Array.isArray(value) || !value.every(isAreaPoint)) {
    throw new Error('La respuesta remota contiene una sala con un área inválida.');
  }
  const error = validarAreaSala(value);
  if (error) throw new Error(`La respuesta remota contiene una sala inválida: ${error}`);
  return value;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isUserRole(value: unknown): value is UserRole | null {
  return value === null || USER_ROLES.some((role) => role === value);
}
