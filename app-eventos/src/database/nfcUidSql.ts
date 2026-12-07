/**
 * Expresión SQLite que normaliza un UID NFC igual que `normalizeTagUid`: en mayúsculas y sin `:`,
 * `-` ni espacios (el seed guarda los UID con `:`; las pulseras vinculadas desde el móvil, sin
 * ellos). La usan las búsquedas por UID y el índice único por evento de `nfc_tags` (migración 24).
 */
export function normalizedUidSql(column: string): string {
  return `REPLACE(REPLACE(REPLACE(UPPER(${column}), ':', ''), '-', ''), ' ', '')`;
}
