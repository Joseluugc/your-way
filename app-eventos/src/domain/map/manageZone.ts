import type { UserRole, UUID, Zone } from './mapTypes';

export interface ManageZoneInput {
  id?: UUID;
  name: string;
  max_capacity: number;
  required_role: UserRole;
  evento_id: UUID;
  map_x: number;
  map_y: number;
}

export interface ManageZoneRepositoryPort {
  saveZone(zone: Zone): Promise<void>;
}

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function createOrUpdateZone(
  activeRole: UserRole,
  input: ManageZoneInput,
  repository: ManageZoneRepositoryPort,
  generateId: () => UUID = generateZoneUuidV4,
): Promise<Zone> {
  if (activeRole !== 'STAFF') {
    throw new Error('No tienes autorización para gestionar salas. Se requiere el rol STAFF.');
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
  if (!Number.isFinite(input.map_x) || input.map_x < 0 || input.map_x > 100 ||
      !Number.isFinite(input.map_y) || input.map_y < 0 || input.map_y > 100) {
    throw new Error('Elige una posición válida dentro del plano (coordenadas entre 0 y 100).');
  }
  if (!UUID_V4_PATTERN.test(input.evento_id)) {
    throw new Error('Selecciona un evento válido para la sala.');
  }
  if (input.id !== undefined && !UUID_V4_PATTERN.test(input.id)) {
    throw new Error('El identificador de la sala no es válido.');
  }

  const zone: Zone = {
    id: input.id ?? generateId(),
    name,
    max_capacity: input.max_capacity,
    current_capacity: null,
    required_role: input.required_role,
    evento_id: input.evento_id,
    map_x: input.map_x,
    map_y: input.map_y,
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
