export const MAX_AFORO_GLOBAL = 2_147_483_647;
export const MAX_MAPA_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAPA_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export interface ImagenMapaSeleccionada {
  uri: string;
  mimeType: string | null;
  sizeBytes: number | null;
}

export interface MetadatosImagenMapa {
  mimeType: unknown;
  sizeBytes: unknown;
}

export function validarAforoGlobal(value: unknown): string | null {
  if (value === null || value === undefined) {
    return 'El aforo global es obligatorio.';
  }
  if (typeof value === 'string' && value.trim().length === 0) {
    return 'El aforo global es obligatorio.';
  }
  if (typeof value !== 'number' && typeof value !== 'string') {
    return 'El aforo global debe ser un número entero.';
  }

  const parsed =
    typeof value === 'number'
      ? value
      : /^-?\d+$/.test(value.trim())
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    return 'El aforo global debe ser un número entero.';
  }
  if (parsed < 1) {
    return 'El aforo global debe ser al menos 1.';
  }
  if (parsed > MAX_AFORO_GLOBAL) {
    return 'El aforo global no puede superar 2.147.483.647.';
  }
  return null;
}

export function validarImagenMapa(image: MetadatosImagenMapa): string | null {
  if (
    typeof image.mimeType !== 'string' ||
    !MAPA_IMAGE_MIME_TYPES.some((mimeType) => mimeType === image.mimeType)
  ) {
    return 'El plano debe estar en formato JPEG, PNG o WebP.';
  }
  if (
    typeof image.sizeBytes !== 'number' ||
    !Number.isFinite(image.sizeBytes) ||
    !Number.isInteger(image.sizeBytes) ||
    image.sizeBytes < 0
  ) {
    return 'No se pudo determinar el tamaño de la imagen del plano.';
  }
  if (image.sizeBytes > MAX_MAPA_IMAGE_BYTES) {
    return 'El plano no puede superar los 5 MB.';
  }
  return null;
}
