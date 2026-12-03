import type { RolGlobal } from '../auth/authTypes';
import type { UserRole, UUID, Zone } from './mapTypes';
import {
  calcularCentroideArea,
  validarAreaSala,
  validarSolapeAreaSala,
  type PuntoMapa,
} from './areaSala.ts';

export interface ZoneManagementActor {
  userId: UUID | null;
  globalRole: RolGlobal | null;
  eventId: UUID | null;
  eventRole: UserRole | null;
  organizerId: UUID | null;
  eventFinalizadoAt: string | null;
  eventDeletedAt: string | null;
}

export interface ManageZoneInput {
  id?: UUID;
  name: string;
  max_capacity: number;
  required_role: UserRole;
  evento_id: UUID;
  area: PuntoMapa[];
}

export interface ManageZoneRepositoryPort {
  getZones(eventId?: string | null): Promise<Zone[]>;
  saveZone(zone: Zone): Promise<void>;
}

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function puedeGestionarSala(actor: ZoneManagementActor, eventId: UUID): boolean {
  const eventoEditable =
    actor.eventId === eventId &&
    actor.eventFinalizadoAt === null &&
    actor.eventDeletedAt === null;
  const esOrganizador =
    actor.globalRole === 'ADMIN' &&
    actor.userId !== null &&
    actor.userId === actor.organizerId &&
    eventoEditable;
  const esStaffActivo =
    actor.globalRole === 'USER' &&
    actor.eventRole === 'STAFF' &&
    eventoEditable;
  return esOrganizador || esStaffActivo;
}

export async function createOrUpdateZone(
  actor: ZoneManagementActor,
  input: ManageZoneInput,
  repository: ManageZoneRepositoryPort,
  generateId: () => UUID = generateZoneUuidV4,
): Promise<Zone> {
  if (!puedeGestionarSala(actor, input.evento_id)) {
    throw new Error('No tienes autorización para gestionar salas. Se requiere STAFF del evento o su ADMIN organizador.');
  }

  const name = input.name.trim();
  if (name.length === 0) {
    throw new Error('Escribe un nombre para la sala.');
  }
  if (name.length > 100) {
    throw new Error('El nombre de la sala no puede superar los 100 caracteres.');
  }
  if (!Number.isInteger(input.max_capacity) || input.max_capacity <= 0) {
    throw new Error('El aforo máximo debe ser un número entero mayor que cero.');
  }
  if (!UUID_V4_PATTERN.test(input.evento_id)) {
    throw new Error('Selecciona un evento válido para la sala.');
  }
  if (input.id !== undefined && !UUID_V4_PATTERN.test(input.id)) {
    throw new Error('El identificador de la sala no es válido.');
  }
  const areaError = validarAreaSala(input.area);
  if (areaError) throw new Error(areaError);

  const existingZones = await repository.getZones(input.evento_id);
  const overlapError = validarSolapeAreaSala(input.area, existingZones, input.id);
  if (overlapError) throw new Error(overlapError);

  const centroid = calcularCentroideArea(input.area);
  const zone: Zone = {
    id: input.id ?? generateId(),
    name,
    max_capacity: input.max_capacity,
    current_capacity: null,
    required_role: input.required_role,
    evento_id: input.evento_id,
    map_x: centroid.x,
    map_y: centroid.y,
    area: input.area.map(({ x, y }) => ({ x, y })),
    creado_por: actor.userId,
    deleted_at: null,
    sync_status: 'PENDING',
  };
  await repository.saveZone(zone);
  return zone;
}

export function generateZoneUuidV4(): UUID {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const value = Math.floor(Math.random() * 16);
    return (character === 'x' ? value : (value & 0x3) | 0x8).toString(16);
  });
}
