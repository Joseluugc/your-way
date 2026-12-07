/**
 * Registro NDEF de la pulsera personal de Your Way, versión `p1` (Spec 15).
 * TypeScript puro: no depende de React Native ni de Expo.
 *
 * Formato: un único registro de texto (`TNF_WELL_KNOWN`, `RTD_TEXT`, idioma `es`) con
 *
 *   yourway:p1:<user_id>:<evento_id>
 *
 * Los dos identificadores son UUID v4 opacos: la pulsera no lleva nombre, email, empresa, rol
 * ni ningún otro dato personal. La identidad física de la pulsera es siempre su UID de
 * hardware; este registro nunca se usa como UID. El prefijo `yourway:w:<uid>` de la Spec 02
 * sigue identificando los puntos fijos (`nfcTag.ts`).
 */

const PREFIJO_YOUR_WAY = 'yourway:';

/** Versión del registro que escribe y entiende esta app. */
export const VERSION_REGISTRO_PULSERA = 'p1';

/** Idioma del registro de texto NDEF. */
export const IDIOMA_REGISTRO_PULSERA = 'es';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Lo que guarda la pulsera: a quién pertenece y en qué evento. */
export interface RegistroPulsera {
  userId: string;
  eventoId: string;
}

export type MotivoRegistroPulseraNoValido =
  /** No hay registro de pulsera de Your Way (texto ajeno, punto fijo `w` o datos inválidos). */
  | 'UNKNOWN_RECORD'
  /** Es un registro de pulsera de una versión que esta app no entiende: hay que actualizarla. */
  | 'UNSUPPORTED_VERSION';

/** Resultado de interpretar un texto NDEF: nunca lanza. Los UUID salen en minúsculas. */
export type InterpretacionRegistroPulsera =
  | ({ ok: true } & RegistroPulsera)
  | { ok: false; motivo: MotivoRegistroPulseraNoValido };

export function esUuidV4(valor: string): boolean {
  return UUID_V4.test(valor);
}

/**
 * Codifica el texto del registro. Lanza `RangeError` si algún identificador no es un UUID v4:
 * es un error de programación, no un dato que venga de la etiqueta.
 */
export function codificarRegistroPulsera({ userId, eventoId }: RegistroPulsera): string {
  if (!esUuidV4(userId) || !esUuidV4(eventoId)) {
    throw new RangeError('El registro de la pulsera necesita un user_id y un evento_id UUID v4.');
  }
  return `${PREFIJO_YOUR_WAY}${VERSION_REGISTRO_PULSERA}:${userId.toLowerCase()}:${eventoId.toLowerCase()}`;
}

/**
 * Interpreta un texto NDEF. El prefijo y la versión se comparan sin distinguir mayúsculas.
 * Una versión `p<n>` distinta de `p1` da `UNSUPPORTED_VERSION`; cualquier otro texto (incluido
 * el `yourway:w:<uid>` de los puntos fijos), `UNKNOWN_RECORD`.
 */
export function interpretarRegistroPulsera(texto: string): InterpretacionRegistroPulsera {
  const limpio = texto.trim();
  if (!limpio.toLowerCase().startsWith(PREFIJO_YOUR_WAY)) {
    return { ok: false, motivo: 'UNKNOWN_RECORD' };
  }
  const [version = '', ...ids] = limpio.slice(PREFIJO_YOUR_WAY.length).split(':');
  const versionNormalizada = version.toLowerCase();
  if (versionNormalizada !== VERSION_REGISTRO_PULSERA) {
    return /^p\d+$/.test(versionNormalizada)
      ? { ok: false, motivo: 'UNSUPPORTED_VERSION' }
      : { ok: false, motivo: 'UNKNOWN_RECORD' };
  }
  const [userId, eventoId] = ids;
  if (ids.length !== 2 || !userId || !eventoId || !esUuidV4(userId) || !esUuidV4(eventoId)) {
    return { ok: false, motivo: 'UNKNOWN_RECORD' };
  }
  return { ok: true, userId: userId.toLowerCase(), eventoId: eventoId.toLowerCase() };
}

/**
 * Busca el registro de pulsera entre los textos NDEF de una etiqueta. Gana el primero válido;
 * si no hay ninguno, `UNSUPPORTED_VERSION` si alguno es de otra versión y, si no,
 * `UNKNOWN_RECORD` (también con la etiqueta vacía).
 */
export function buscarRegistroPulsera(textos: readonly string[]): InterpretacionRegistroPulsera {
  let versionNoSoportada = false;
  for (const texto of textos) {
    const interpretacion = interpretarRegistroPulsera(texto);
    if (interpretacion.ok) return interpretacion;
    versionNoSoportada ||= interpretacion.motivo === 'UNSUPPORTED_VERSION';
  }
  return { ok: false, motivo: versionNoSoportada ? 'UNSUPPORTED_VERSION' : 'UNKNOWN_RECORD' };
}

/** `true` si entre los textos releídos está exactamente el registro esperado. */
export function contieneRegistroPulsera(
  textos: readonly string[],
  esperado: RegistroPulsera,
): boolean {
  const leido = buscarRegistroPulsera(textos);
  return (
    leido.ok &&
    leido.userId === esperado.userId.toLowerCase() &&
    leido.eventoId === esperado.eventoId.toLowerCase()
  );
}

function bytesUtf8(texto: string): number {
  let bytes = 0;
  for (const caracter of texto) {
    const punto = caracter.codePointAt(0) ?? 0;
    bytes += punto < 0x80 ? 1 : punto < 0x800 ? 2 : punto < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/**
 * Bytes del mensaje NDEF con un único registro de texto: cabecera (1), longitud del tipo (1),
 * longitud del payload (1 si es un registro corto, 4 si no), tipo `T` (1) y payload (byte de
 * estado, código de idioma y texto en UTF-8). Es lo que se compara con la capacidad NDEF que
 * da la etiqueta.
 */
export function bytesMensajeTexto(texto: string, idioma = IDIOMA_REGISTRO_PULSERA): number {
  const payload = 1 + bytesUtf8(idioma) + bytesUtf8(texto);
  return 1 + 1 + (payload < 256 ? 1 : 4) + 1 + payload;
}

/**
 * Bytes que ocupa el registro de cualquier pulsera (los UUID miden siempre 36 caracteres):
 * 91, así que cabe en una NTAG213 (137 bytes de mensaje NDEF).
 */
export const BYTES_MENSAJE_PULSERA = bytesMensajeTexto(
  codificarRegistroPulsera({
    userId: '00000000-0000-4000-8000-000000000000',
    eventoId: '00000000-0000-4000-8000-000000000000',
  }),
);
