/**
 * Reglas puras para identificar y resolver etiquetas NFC (Spec 02, US-02.2; TASK-21).
 * TypeScript puro: no depende de React Native ni de Expo.
 */

export type NfcTagType = 'USER_WRISTBAND' | 'STAND_POINT' | 'ZONE_CHECKPOINT';

/** Fila de `nfc_tags` tal y como se lee de SQLite. */
export interface NfcTagRow {
  uid: string;
  type: NfcTagType;
  user_id: string | null;
  stand_id: string | null;
  zone_id: string | null;
}

/** Lo que devuelve el lector físico, ya sin tipos de la librería nativa. */
export interface NfcRawTag {
  /** UID físico tal y como lo da la plataforma (hex, con o sin separadores). */
  id: string | null;
  techTypes: string[];
  /** Textos de los registros NDEF de tipo texto o URI, ya decodificados. */
  ndefTexts: string[];
}

export type TagIdSource = 'HARDWARE' | 'NDEF';

export interface TagIdentity {
  uid: string;
  source: TagIdSource;
}

/** Etiqueta resuelta: su tipo y el id de la entidad a la que pertenece. */
export type ResolvedNfcTag =
  | { type: 'USER_WRISTBAND'; uid: string; userId: string }
  | { type: 'STAND_POINT'; uid: string; standId: string }
  | { type: 'ZONE_CHECKPOINT'; uid: string; zoneId: string };

export type NfcTagResolutionError =
  /** El uid no tiene formato de UID NFC. */
  | 'INVALID_UID'
  /** El uid no está en `nfc_tags`. */
  | 'UNKNOWN_TAG'
  /** La fila existe pero le falta la clave que exige su `type`. */
  | 'INCONSISTENT_TAG';

/** Resultado de resolver un uid: nunca lanza, un fallo es un valor controlado. */
export type NfcTagResolution =
  | { ok: true; tag: ResolvedNfcTag }
  | { ok: false; error: NfcTagResolutionError; uid: string };

/** Puerto de consulta de `nfc_tags`. Lo implementa `NfcTagRepository`. */
export interface NfcTagLookupPort {
  /** Busca por uid normalizado; debe encontrar también filas guardadas con separadores. */
  findByUid(uid: string): Promise<NfcTagRow | null>;
}

/** Consulta de `nfc_tags` dentro de un evento (Spec 16). Lo implementa `NfcTagRepository`. */
export interface NfcTagEventLookupPort {
  /** Etiqueta activa del evento con ese uid normalizado (compara también filas con separadores). */
  findByUidInEvent(eventoId: string, uid: string): Promise<NfcTagRow | null>;
}

/** Prefijo del registro NDEF de Your Way: `yourway:w:<uid>`. */
export const YOUR_WAY_NDEF_PREFIX = 'yourway:w:';

/**
 * Los UID reales miden 4, 7 o 10 bytes (NFC-A) u 8 (NFC-V). Se acepta cualquier longitud
 * entre 4 y 10 bytes porque las etiquetas del seed de la demo tienen 6 (`04:A1:00:00:00:01`).
 */
const MIN_UID_BYTES = 4;
const MAX_UID_BYTES = 10;

/**
 * Normaliza un UID: hexadecimal en mayúsculas, sin separadores (`:`, `-`, espacios).
 * Devuelve `null` si no es un UID válido.
 */
export function normalizeTagUid(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const hex = raw.replace(/[\s:-]/g, '').toUpperCase();
  if (!/^[0-9A-F]+$/.test(hex) || hex.length % 2 !== 0) {
    return null;
  }
  const bytes = hex.length / 2;
  return bytes >= MIN_UID_BYTES && bytes <= MAX_UID_BYTES ? hex : null;
}

/** Extrae el UID de un texto NDEF `yourway:w:<uid>`, o `null` si no es de Your Way. */
export function parseYourWayNdef(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed.toLowerCase().startsWith(YOUR_WAY_NDEF_PREFIX)) {
    return null;
  }
  return normalizeTagUid(trimmed.slice(YOUR_WAY_NDEF_PREFIX.length));
}

/** Codifica el texto del registro NDEF de Your Way para un UID ya normalizado. */
export function encodeYourWayNdef(uid: string): string {
  return `${YOUR_WAY_NDEF_PREFIX}${uid}`;
}

/**
 * Decide el identificador de una lectura física: el UID si existe; si no (p. ej. iOS con
 * una sesión solo NDEF), el registro NDEF de Your Way.
 */
export function identifyTag(tag: NfcRawTag): TagIdentity | null {
  const hardwareUid = normalizeTagUid(tag.id);
  if (hardwareUid) {
    return { uid: hardwareUid, source: 'HARDWARE' };
  }
  for (const text of tag.ndefTexts) {
    const ndefUid = parseYourWayNdef(text);
    if (ndefUid) {
      return { uid: ndefUid, source: 'NDEF' };
    }
  }
  return null;
}

/** Clasifica una fila de `nfc_tags` (o su ausencia) para un uid ya normalizado. */
export function classifyTagRow(uid: string, row: NfcTagRow | null): NfcTagResolution {
  if (!row) {
    return { ok: false, error: 'UNKNOWN_TAG', uid };
  }
  switch (row.type) {
    case 'USER_WRISTBAND':
      if (row.user_id) return { ok: true, tag: { type: row.type, uid, userId: row.user_id } };
      break;
    case 'STAND_POINT':
      if (row.stand_id) return { ok: true, tag: { type: row.type, uid, standId: row.stand_id } };
      break;
    case 'ZONE_CHECKPOINT':
      if (row.zone_id) return { ok: true, tag: { type: row.type, uid, zoneId: row.zone_id } };
      break;
  }
  return { ok: false, error: 'INCONSISTENT_TAG', uid };
}

/**
 * Resuelve un uid contra `nfc_tags`: devuelve su tipo y el id asociado (usuario, estand o
 * zona). Un uid inválido, desconocido o con datos incompletos devuelve un error controlado.
 * Solo consulta la base local: funciona igual sin conexión.
 */
export async function resolveTagUid(
  rawUid: string,
  lookup: NfcTagLookupPort,
): Promise<NfcTagResolution> {
  const uid = normalizeTagUid(rawUid);
  if (!uid) {
    return { ok: false, error: 'INVALID_UID', uid: rawUid };
  }
  return classifyTagRow(uid, await lookup.findByUid(uid));
}
