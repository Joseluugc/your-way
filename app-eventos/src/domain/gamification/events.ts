/**
 * Eventos de dominio del módulo de Gamificación (contracts/domain-events.md).
 * Otros módulos pueden importar SOLO estos tipos.
 * Todos los payloads llevan `v: 1` y las fechas son strings ISO 8601 en UTC.
 */
// --- Eventos de entrada (los consume Gamificación) ---

/** Productor: NFC Puerta (Hugo). Efecto: `assignFaction`. */
export interface AttendeeWristbandWritten {
  v: 1;
  /** Asistente vinculado a la pulsera. */
  userId: string;
  eventoId: string;
  /** UID NDEF de la pulsera. */
  wristbandUid: string;
  writtenAt: string;
}

/** Productor: Lectura NFC (Hugo). Efecto: `handleStandScanned`. */
export interface StandNfcScanned {
  v: 1;
  /** Asistente que escanea (lo resuelve el módulo NFC). */
  userId: string;
  /** Resuelto a partir de `nfc_tags` (`type = 'STAND_POINT'`). */
  standId: string;
  tagUid: string;
  scannedAt: string;
}

/**
 * Productor: Control de accesos (`processDoorScan`, US-5.2) tras un `ENTRY_GRANTED`.
 * Efecto: desbloquear los logros de la sala (Spec 12, US-12.5). Se publica tras guardar el
 * `ENTRY` en SQLite; `ENTRY_DENIED` y las salidas no lo publican.
 */
export interface ZoneEntryRegistered {
  v: 1;
  /** Persona que entra (dueña de la pulsera), no el STAFF que escanea. */
  userId: string;
  zoneId: string;
  registeredAt: string;
}

// --- Eventos de salida (los publica Gamificación) ---

export type HapticFeedbackKind = 'STAMP_SUCCESS' | 'ACHIEVEMENT_UNLOCKED' | 'ROULETTE_WIN';

/** Consumidor: Accesibilidad (Javi). */
export interface HapticFeedbackRequested {
  v: 1;
  kind: HapticFeedbackKind;
  requestedAt: string;
}

export type TipoRecompensa = 'SELLO' | 'LOGRO' | 'INSIGNIA';

/**
 * Consumidor: el aviso flotante (`AvisosRecompensaProvider`, Spec 17, US-17.5). Se publica en el
 * móvil de quien consigue el sello, el logro o el nivel de la insignia, tras guardarlo en SQLite.
 * Los logros de sala se guardan en el móvil del STAFF y no lo publican.
 */
export interface RecompensaConseguida {
  v: 1;
  tipo: TipoRecompensa;
  /** «Sello conseguido», «Logro desbloqueado» o «Insignia mejorada». */
  titulo: string;
  /** Nombre del estand, del logro o del nivel. */
  detalle: string;
  at: string;
}

export type StarRating = 1 | 2 | 3 | 4 | 5;

/** Consumidor: Dashboard (Joselu). Se publica tras persistir en local. */
export interface StandRatingSubmitted {
  v: 1;
  ratingId: string;
  userId: string;
  standId: string;
  eventoId: string;
  stars: StarRating;
  submittedAt: string;
}

/** Mapa nombre → payload de los eventos públicos del módulo. */
export interface GamificationEventMap {
  AttendeeWristbandWritten: AttendeeWristbandWritten;
  StandNfcScanned: StandNfcScanned;
  ZoneEntryRegistered: ZoneEntryRegistered;
  HapticFeedbackRequested: HapticFeedbackRequested;
  RecompensaConseguida: RecompensaConseguida;
  StandRatingSubmitted: StandRatingSubmitted;
}

export type GamificationEventName = keyof GamificationEventMap;
