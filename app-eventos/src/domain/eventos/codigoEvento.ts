/**
 * Códigos para unirse a un evento y contenido de sus QR (Spec 09b).
 *
 * Cada evento tiene dos códigos de 6 caracteres: `codigo` (asistentes) y `codigo_staff`.
 * Los genera el móvil al crear el evento, también sin conexión.
 */

/** 31 símbolos, sin `0`, `O`, `1`, `I` ni `L`: se dictan sin ambigüedad. */
export const ALFABETO_CODIGO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const LONGITUD_CODIGO = 6;

/** Mayor múltiplo de 31 que cabe en un byte (8 × 31): los bytes ≥ 248 se descartan. */
const LIMITE_SIN_SESGO = Math.floor(256 / ALFABETO_CODIGO.length) * ALFABETO_CODIGO.length;

const PATRON_CODIGO = new RegExp(`^[A-Z0-9]{${LONGITUD_CODIGO}}$`);

export const PREFIJO_QR = 'your-way://unirse?codigo=';

/** Devuelve `cantidad` bytes aleatorios criptográficamente seguros (p. ej. `expo-crypto`). */
export type BytesAleatorios = (cantidad: number) => Uint8Array;

/**
 * Genera un código del alfabeto sin sesgo: cada byte aceptado se reduce módulo 31, y los
 * que harían más probables los primeros símbolos (≥ 248) se descartan y se piden más.
 */
export function generarCodigoEvento(bytesAleatorios: BytesAleatorios): string {
  let codigo = '';
  while (codigo.length < LONGITUD_CODIGO) {
    for (const byte of bytesAleatorios(LONGITUD_CODIGO - codigo.length)) {
      if (byte < LIMITE_SIN_SESGO) {
        codigo += ALFABETO_CODIGO[byte % ALFABETO_CODIGO.length];
      }
    }
  }
  return codigo;
}

/** Los dos códigos de un evento, siempre distintos entre sí. */
export function generarCodigosEvento(bytesAleatorios: BytesAleatorios): {
  codigo: string;
  codigoStaff: string;
} {
  const codigo = generarCodigoEvento(bytesAleatorios);
  let codigoStaff = generarCodigoEvento(bytesAleatorios);
  while (codigoStaff === codigo) {
    codigoStaff = generarCodigoEvento(bytesAleatorios);
  }
  return { codigo, codigoStaff };
}

/** Quita espacios y guiones y pasa a mayúsculas lo que escribe el usuario. */
export function normalizarCodigo(texto: string): string {
  return texto.replace(/[\s-]/g, '').toUpperCase();
}

/**
 * ¿Tiene formato de código? Admite cualquier letra o número (no solo el alfabeto generado),
 * de modo que siguen valiendo códigos fijos como `YWDEMO`. Espera un código ya normalizado.
 */
export function esCodigoValido(codigo: string): boolean {
  return PATRON_CODIGO.test(codigo);
}

/** Contenido de los dos QR: el rol lo decide el código, nunca un parámetro. */
export function crearContenidoQr(codigo: string): string {
  return `${PREFIJO_QR}${codigo}`;
}

/**
 * Código normalizado de un QR de Your Way, o `null` si el QR no empieza por el prefijo.
 * No valida el formato del código: eso lo hace `esCodigoValido`, igual que con el teclado.
 */
export function leerContenidoQr(contenido: string): string | null {
  const texto = contenido.trim();
  if (!texto.startsWith(PREFIJO_QR)) return null;
  return normalizarCodigo(texto.slice(PREFIJO_QR.length));
}
