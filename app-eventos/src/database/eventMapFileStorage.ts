import { File, Paths } from 'expo-file-system';
import {
  MAX_MAPA_IMAGE_BYTES,
  validarImagenMapa,
  type ImagenMapaSeleccionada,
} from '../domain/eventos/validarEventoMapa.ts';
import { generarUuidV4 } from '../domain/eventos/uuidV4';
import { bytesAleatorios } from '../lib/bytesAleatorios';

export interface EventMapStoragePort {
  copyToDocuments(image: ImagenMapaSeleccionada, eventId: string): Promise<string>;
  delete(uri: string): Promise<void>;
}

export interface EventMapFilePort extends EventMapStoragePort {
  exists(uri: string): boolean;
  downloadToDocuments(signedUrl: string, eventId: string, remotePath: string): Promise<string>;
}

function extensionForMimeType(mimeType: string): string {
  switch (mimeType) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    default:
      throw new Error('El plano debe estar en formato JPEG, PNG o WebP.');
  }
}

export function mimeTypeForMapUri(uri: string): string {
  const extension = uri.split(/[?#]/, 1)[0].split('.').pop()?.toLowerCase();
  switch (extension) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    default:
      throw new Error('El plano local debe estar en formato JPEG, PNG o WebP.');
  }
}

export function remoteMapPathForEvent(eventId: string, mimeType: string, localUri?: string): string {
  const extension = extensionForMimeType(mimeType);
  const fileName = localUri?.split(/[?#]/, 1)[0].split('/').pop() ?? '';
  const prefix = `mapa-${eventId}-`;
  const fileId = fileName.startsWith(prefix)
    ? new RegExp(
      '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\\.(jpg|png|webp)$',
      'i',
    ).exec(fileName.slice(prefix.length))?.[1]
    : undefined;
  return `${eventId}/${fileId ?? eventId}.${extension}`;
}

export function validarRutaRemotaMapa(eventId: string, remotePath: string): void {
  const [remoteEventId, fileName, ...extraSegments] = remotePath.split('/');
  if (
    remoteEventId !== eventId ||
    extraSegments.length > 0 ||
    !fileName ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i.test(fileName)
  ) {
    throw new Error('La ruta remota del plano no tiene el formato esperado.');
  }
}

export const eventMapFileStorage: EventMapFilePort = {
  async copyToDocuments(image, eventId) {
    const validationError = validarImagenMapa(image);
    if (validationError) throw new Error(validationError);
    if (typeof image.mimeType !== 'string') {
      throw new Error('El plano debe estar en formato JPEG, PNG o WebP.');
    }

    const destination = new File(
      Paths.document,
      `mapa-${eventId}-${generarUuidV4(bytesAleatorios)}.${extensionForMimeType(image.mimeType)}`,
    );
    try {
      await new File(image.uri).copy(destination);
      if (!destination.exists) {
        throw new Error('El archivo copiado no está disponible en el almacenamiento local.');
      }
      return destination.uri;
    } catch (error) {
      try {
        if (destination.exists) await destination.delete();
      } catch (cleanupError) {
        throw new Error(
          `No se pudo copiar el plano (${messageFor(error)}) ni limpiar el archivo parcial (${messageFor(cleanupError)}).`,
        );
      }
      throw new Error(`No se pudo copiar el plano al almacenamiento local (${messageFor(error)}).`);
    }
  },
  async delete(uri) {
    const file = new File(uri);
    if (file.exists) await file.delete();
  },
  exists(uri) {
    return new File(uri).exists;
  },
  async downloadToDocuments(signedUrl, eventId, remotePath) {
    validarRutaRemotaMapa(eventId, remotePath);
    const fileName = remotePath.split('/')[1];
    if (!fileName) throw new Error('La ruta remota del plano no tiene el formato esperado.');
    const extension = fileName.split('.').pop()?.toLowerCase();
    if (!extension) throw new Error('La ruta remota del plano no tiene el formato esperado.');

    const destination = new File(Paths.document, `mapa-${eventId}-remoto.${extension}`);
    if (
      destination.exists &&
      destination.size !== null &&
      destination.size > 0 &&
      destination.size <= MAX_MAPA_IMAGE_BYTES
    ) {
      return destination.uri;
    }

    try {
      if (destination.exists) await destination.delete();
      await File.downloadFileAsync(signedUrl, destination, { idempotent: true });
      if (
        !destination.exists ||
        destination.size === null ||
        destination.size <= 0 ||
        destination.size > MAX_MAPA_IMAGE_BYTES
      ) {
        throw new Error('El archivo descargado no tiene un tamaño válido.');
      }
      return destination.uri;
    } catch (error) {
      try {
        if (destination.exists) await destination.delete();
      } catch (cleanupError) {
        throw new Error(
          `No se pudo descargar el plano (${messageFor(error)}) ni limpiar el archivo parcial (${messageFor(cleanupError)}).`,
        );
      }
      throw new Error(`No se pudo descargar el plano al almacenamiento local (${messageFor(error)}).`);
    }
  },
};

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
