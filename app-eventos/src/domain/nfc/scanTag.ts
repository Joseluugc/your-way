import { NfcReadError, type NfcReader, type NfcReadFailureReason, type NfcTagRead, type NfcUidSource } from './nfcReader.ts';
import {
  resolveTagUid,
  type NfcTagLookupPort,
  type NfcTagResolutionError,
  type NfcTagType,
  type ResolvedNfcTag,
} from './nfcTag.ts';

/** Registro local de cada lectura (diagnóstico de la prueba de concepto de la Spec 02). */
export interface NfcScanRecord {
  id: string;
  uid: string;
  uidSource: NfcUidSource;
  techTypes: string[];
  ndefTexts: string[];
  resolution: NfcTagType | NfcTagResolutionError;
  durationMs: number;
  scannedAt: string;
}

/** Puerto de persistencia de la prueba de concepto. Lo implementa `NfcTagRepository`. */
export interface NfcTagRepositoryPort extends NfcTagLookupPort {
  recordScan(record: NfcScanRecord): Promise<void>;
}

export type ScanOutcome =
  | { ok: true; tag: ResolvedNfcTag; record: NfcScanRecord }
  /** Se leyó la etiqueta, pero no se pudo resolver contra `nfc_tags`. */
  | { ok: false; reason: NfcTagResolutionError; uid: string; record: NfcScanRecord }
  /** No se llegó a leer ninguna etiqueta. */
  | { ok: false; reason: NfcReadFailureReason };

export interface ScanTagDependencies {
  reader: NfcReader;
  repository: NfcTagRepositoryPort;
  now: () => Date;
  newId: () => string;
}

/**
 * Lee una etiqueta, la resuelve contra `nfc_tags` y guarda la lectura en local.
 * Nunca consulta la red: funciona igual sin conexión.
 */
export async function scanTag(deps: ScanTagDependencies): Promise<ScanOutcome> {
  let read: NfcTagRead;
  try {
    read = await deps.reader.readTag();
  } catch (error) {
    return { ok: false, reason: error instanceof NfcReadError ? error.reason : 'FAILED' };
  }

  // El tiempo se mide desde la detección hasta tener la etiqueta resuelta.
  const detectedAt = deps.now();
  const resolution = await resolveTagUid(read.uid, deps.repository);
  const record: NfcScanRecord = {
    id: deps.newId(),
    uid: read.uid,
    uidSource: read.source,
    techTypes: read.techTypes,
    ndefTexts: read.ndefTexts,
    resolution: resolution.ok ? resolution.tag.type : resolution.error,
    durationMs: Math.max(0, deps.now().getTime() - detectedAt.getTime()),
    scannedAt: detectedAt.toISOString(),
  };
  await deps.repository.recordScan(record);

  return resolution.ok
    ? { ok: true, tag: resolution.tag, record }
    : { ok: false, reason: resolution.error, uid: read.uid, record };
}
