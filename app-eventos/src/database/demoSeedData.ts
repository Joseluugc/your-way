/**
 * Datos de la demo en vivo (Spec 06, US-06.1).
 *
 * Fuente única de los UUID fijos: los carga la base local en modo desarrollo
 * (`seedDevData`) y deben coincidir con `supabase/seed.sql`. El test
 * `tests/demoSeed.test.mjs` falla si ambos divergen.
 *
 * Los UUID siguen el formato v4 (versión 4, variante 8) con un prefijo por entidad:
 * d1 = usuarios, d2 = zonas, d3 = estands, d4 = etiquetas NFC, d6 = registros de acceso,
 * d7 = retos de los estands (Spec 13), d8 = logros de stands y salas y d9 = tramos de premio
 * (Spec 12).
 */
import { MAP_SEED_EVENTS } from '../domain/map/mapMockData.ts';
import type { AccessLog, UserRole } from '../domain/map/mapTypes.ts';
import type { RetoStand } from '../domain/retos/reto.ts';
import type { EventAchievement } from '../domain/gamification/logrosEvento.ts';
import type { PrizeTier } from '../domain/gamification/types.ts';

export type NfcTagType = 'USER_WRISTBAND' | 'STAND_POINT' | 'ZONE_CHECKPOINT';

export interface DemoUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  company: string | null;
}

export interface DemoZone {
  id: string;
  name: string;
  max_capacity: number;
  required_role: UserRole;
  /** Área de la sala (Spec 12): rectángulo en coordenadas 0–100, sin solapes. */
  area: { x: number; y: number }[];
  /** Centroide del área. */
  map_x: number;
  map_y: number;
}

export interface DemoStand {
  id: string;
  name: string;
  owner_id: string | null;
  map_x: number;
  map_y: number;
  evento_id: string;
  zone_id: string;
}

export interface DemoNfcTag {
  id: string;
  uid: string;
  type: NfcTagType;
  user_id: string | null;
  stand_id: string | null;
  zone_id: string | null;
  /** Spec 15: evento de la etiqueta (el del estand, la sala o el miembro). */
  evento_id: string;
}

/** Evento al que pertenecen los estands de la demo (ya existe en local desde la migración 3). */
export const DEMO_EVENTO = MAP_SEED_EVENTS[0];

const uuid = (prefix: string, n: number) =>
  `${prefix}000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const nfcUid = (group: string, n: number) =>
  `04:${group}:00:00:00:${n.toString(16).toUpperCase().padStart(2, '0')}`;

/**
 * Miembros del evento demo. `role` es su rol en el evento (`evento_miembros.rol` de
 * `supabase/seed.sql`), no el rol global: el `users.role` local guarda el rol en el evento
 * (Spec 09b). Elena (d1…08) es la ADMIN organizadora y no se guarda en local.
 */
export const DEMO_USERS: DemoUser[] = [
  { id: uuid('d1', 1), name: 'Ana Gómez', email: 'ana.gomez@yourway.demo', role: 'ATTENDEE', company: null },
  { id: uuid('d1', 2), name: 'Luis Martín', email: 'luis.martin@yourway.demo', role: 'ATTENDEE', company: null },
  { id: uuid('d1', 3), name: 'Lucía Fernández', email: 'lucia.fernandez@yourway.demo', role: 'ATTENDEE', company: 'Universidad de Córdoba' },
  { id: uuid('d1', 4), name: 'Pablo Ruiz', email: 'pablo.ruiz@yourway.demo', role: 'ATTENDEE', company: null },
  { id: uuid('d1', 5), name: 'Sara Molina', email: 'sara.molina@yourway.demo', role: 'ATTENDEE', company: 'StartUp Lab' },
  { id: uuid('d1', 6), name: 'María López', email: 'maria.lopez@yourway.demo', role: 'VIP', company: 'Inversores Sur' },
  { id: uuid('d1', 7), name: 'Javier Torres', email: 'javier.torres@yourway.demo', role: 'VIP', company: 'Ayuntamiento' },
  { id: uuid('d1', 9), name: 'Diego Castro', email: 'diego.castro@yourway.demo', role: 'STAFF', company: 'Your Way' },
  { id: uuid('d1', 10), name: 'Carlos Ruiz', email: 'carlos.ruiz@yourway.demo', role: 'EXHIBITOR', company: 'Tech Solutions' },
];

const EXHIBITOR_ID = uuid('d1', 10);

/**
 * Usuario solo de desarrollo, sin pulsera: permite probar la vinculación de una pulsera nueva
 * (prueba de concepto NFC de la Spec 02). No está en `supabase/seed.sql`, donde cada usuario
 * de la demo tiene su pulsera.
 */
export const DEV_USERS_WITHOUT_WRISTBAND: DemoUser[] = [
  { id: uuid('d5', 1), name: 'Marta Sánchez', email: 'marta.sanchez@yourway.demo', role: 'ATTENDEE', company: null },
];

const rectangulo = (x1: number, y1: number, x2: number, y2: number) => [
  { x: x1, y: y1 },
  { x: x2, y: y1 },
  { x: x2, y: y2 },
  { x: x1, y: y2 },
];

/** Las áreas contienen los estands de su `zone_id` (el Pabellón, los tres primeros; la VIP, el cuarto). */
export const DEMO_ZONES: DemoZone[] = [
  { id: uuid('d2', 1), name: 'Pabellón General', max_capacity: 300, required_role: 'ATTENDEE', area: rectangulo(10, 50, 72, 88), map_x: 41, map_y: 69 },
  { id: uuid('d2', 2), name: 'Zona VIP & Lounge', max_capacity: 50, required_role: 'VIP', area: rectangulo(76, 64, 96, 92), map_x: 86, map_y: 78 },
  { id: uuid('d2', 3), name: 'Backstage Staff', max_capacity: 20, required_role: 'STAFF', area: rectangulo(76, 10, 96, 40), map_x: 86, map_y: 25 },
];

/** Coordenadas en el sistema del plano (`map-units-0-100`). */
export const DEMO_STANDS: DemoStand[] = [
  { id: uuid('d3', 1), name: 'Tech Solutions', owner_id: EXHIBITOR_ID, map_x: 20, map_y: 62, evento_id: DEMO_EVENTO.id, zone_id: uuid('d2', 1) },
  { id: uuid('d3', 2), name: 'AI & Data Lab', owner_id: EXHIBITOR_ID, map_x: 42, map_y: 74, evento_id: DEMO_EVENTO.id, zone_id: uuid('d2', 1) },
  { id: uuid('d3', 3), name: 'Rincón Sostenible', owner_id: null, map_x: 66, map_y: 60, evento_id: DEMO_EVENTO.id, zone_id: uuid('d2', 1) },
  { id: uuid('d3', 4), name: 'Lounge Partners', owner_id: null, map_x: 84, map_y: 78, evento_id: DEMO_EVENTO.id, zone_id: uuid('d2', 2) },
];

/**
 * Retos de la demo (Spec 13): un cuestionario en «AI & Data Lab» (de Carlos, que puede editarlo
 * desde «Mi stand») y un minijuego en «Rincón Sostenible». «Tech Solutions» y «Lounge Partners»
 * no tienen reto: se sellan al escanearlos.
 */
export const DEMO_RETOS: RetoStand[] = [
  {
    id: uuid('d7', 1),
    standId: uuid('d3', 2),
    tipo: 'CUESTIONARIO',
    preguntas: [
      { enunciado: '¿Qué significa IA?', opciones: ['Inteligencia artificial', 'Internet avanzado', 'Interfaz automática'], correcta: 0 },
      { enunciado: '¿Qué lenguaje se usa más en ciencia de datos?', opciones: ['COBOL', 'Python', 'Pascal', 'Fortran'], correcta: 1 },
      { enunciado: '¿Qué es un dataset?', opciones: ['Un conjunto de datos', 'Un tipo de procesador'], correcta: 0 },
    ],
    aciertosMinimos: 2,
    segundosPorPregunta: 20,
  },
  {
    id: uuid('d7', 2),
    standId: uuid('d3', 3),
    tipo: 'MINIJUEGO',
    minijuegoId: 'serpentina',
    puntuacionMinima: 50,
    limiteSegundos: 90,
  },
];

/**
 * Logros de la demo (Spec 12 y 17): uno por estand y uno por sala no VIP, con nombres
 * representativos. La «Zona VIP & Lounge» no tiene logros ni pegatina (Spec 17 retiró el
 * «Invitado VIP», `d8…02`, que no se reutiliza).
 */
export const DEMO_LOGROS: EventAchievement[] = [
  { id: uuid('d8', 1), evento_id: DEMO_EVENTO.id, stand_id: uuid('d3', 1), zone_id: null, nombre: 'Primer contacto', descripcion: 'Sella el estand de Tech Solutions.' },
  { id: uuid('d8', 3), evento_id: DEMO_EVENTO.id, stand_id: uuid('d3', 2), zone_id: null, nombre: 'Mente artificial', descripcion: 'Supera el quiz de AI & Data Lab.' },
  { id: uuid('d8', 4), evento_id: DEMO_EVENTO.id, stand_id: uuid('d3', 3), zone_id: null, nombre: 'Huella verde', descripcion: 'Sella el estand de Rincón Sostenible.' },
  { id: uuid('d8', 5), evento_id: DEMO_EVENTO.id, stand_id: uuid('d3', 4), zone_id: null, nombre: 'Socio estratégico', descripcion: 'Sella el estand de Lounge Partners.' },
  { id: uuid('d8', 6), evento_id: DEMO_EVENTO.id, stand_id: null, zone_id: uuid('d2', 1), nombre: 'Explorador del pabellón', descripcion: 'Escanea la pegatina del Pabellón General.' },
  { id: uuid('d8', 7), evento_id: DEMO_EVENTO.id, stand_id: null, zone_id: uuid('d2', 3), nombre: 'Detrás del telón', descripcion: 'Escanea la pegatina del Backstage Staff.' },
];

/** Tramos de premio de la demo (Spec 12, TASK-44): 0 %, 50 % y 100 %. */
export const DEMO_TRAMOS: PrizeTier[] = [
  { id: uuid('d9', 1), evento_id: DEMO_EVENTO.id, porcentaje_minimo: 0, premio: 'Pegatina' },
  { id: uuid('d9', 2), evento_id: DEMO_EVENTO.id, porcentaje_minimo: 50, premio: 'Taza' },
  { id: uuid('d9', 3), evento_id: DEMO_EVENTO.id, porcentaje_minimo: 100, premio: 'Camiseta' },
];

/** Número de un UUID de la demo (sus últimas 12 cifras). */
const numeroDemo = (id: string) => Number(id.slice(-12));

/**
 * Una pulsera por usuario, un punto por estand y un control por zona. La pulsera de cada
 * usuario lleva su número (d1…09 → d4…09, `04:A1:00:00:00:09`), así que el hueco de Elena
 * (`…08`) queda libre.
 */
export const DEMO_NFC_TAGS: DemoNfcTag[] = [
  ...DEMO_USERS.map((user) => ({
    id: uuid('d4', numeroDemo(user.id)),
    uid: nfcUid('A1', numeroDemo(user.id)),
    type: 'USER_WRISTBAND' as const,
    user_id: user.id,
    stand_id: null,
    zone_id: null,
    evento_id: DEMO_EVENTO.id,
  })),
  ...DEMO_STANDS.map((stand, index) => ({
    id: uuid('d4', 101 + index),
    uid: nfcUid('B1', index + 1),
    type: 'STAND_POINT' as const,
    user_id: null,
    stand_id: stand.id,
    zone_id: null,
    evento_id: DEMO_EVENTO.id,
  })),
  // Spec 17: las salas VIP no tienen pegatina.
  ...DEMO_ZONES.flatMap((zone, index) => (zone.required_role === 'VIP' ? [] : [{
    id: uuid('d4', 201 + index),
    uid: nfcUid('C1', index + 1),
    type: 'ZONE_CHECKPOINT' as const,
    user_id: null,
    stand_id: null,
    zone_id: zone.id,
    evento_id: DEMO_EVENTO.id,
  }])),
];

/**
 * Entradas a cada zona para que la demo muestre los tres niveles de aforo
 * (`calculateZoneOccupancy`): Pabellón General 60/300 = 20 % (verde), Zona VIP 40/50 = 80 %
 * (naranja) y Backstage 19/20 = 95 % (rojo). Son entradas de público sin pulsera
 * (`user_id` NULL), así que el control de puertas no bloquea a los usuarios de la demo.
 */
export const DEMO_ACCESS_LOG_COUNTS: readonly (readonly [zoneId: string, entries: number])[] = [
  [DEMO_ZONES[0].id, 60],
  [DEMO_ZONES[1].id, 40],
  [DEMO_ZONES[2].id, 19],
];

export const DEMO_ACCESS_LOGS: AccessLog[] = DEMO_ACCESS_LOG_COUNTS.flatMap(([zoneId, entries], zoneIndex) =>
  Array.from({ length: entries }, (_, index) => ({
    id: uuid('d6', (zoneIndex + 1) * 1000 + index + 1),
    user_id: null,
    zone_id: zoneId,
    action: 'ENTRY' as const,
    // Durante el evento demo (10:00-11:30 UTC), una entrada por minuto.
    timestamp: new Date(Date.UTC(2026, 10, 15, 10, index)).toISOString(),
  })),
);
