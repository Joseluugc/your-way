import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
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
  if (uri.startsWith('data:')) {
    const mimeType = /^data:(image\/(?:jpeg|png|webp));/i.exec(uri)?.[1]?.toLowerCase();
    if (mimeType) return mimeType;
  }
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
  const fileName =
    localUri?.startsWith('data:')
      ? /;name=([^;,]+);base64,/i.exec(localUri)?.[1] ?? ''
      : localUri?.split(/[?#]/, 1)[0].split('/').pop() ?? '';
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

    const destinationName =
      `mapa-${eventId}-${generarUuidV4(bytesAleatorios)}.${extensionForMimeType(image.mimeType)}`;
    if (Platform.OS === 'web') {
      try {
        return await copyWebImageToPersistentUri(image, destinationName);
      } catch (error) {
        throw new Error(`No se pudo copiar el plano al almacenamiento local (${messageFor(error)}).`);
      }
    }

    const destination = new File(Paths.document, destinationName);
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
    if (Platform.OS === 'web' && uri.startsWith('data:')) return;
    const file = new File(uri);
    if (file.exists) await file.delete();
  },
  exists(uri) {
    if (Platform.OS === 'web' && uri.startsWith('data:')) {
      return /^data:image\/(?:jpeg|png|webp);name=[^;,]+;base64,.+$/i.test(uri);
    }
    return new File(uri).exists;
  },
  async downloadToDocuments(signedUrl, eventId, remotePath) {
    validarRutaRemotaMapa(eventId, remotePath);
    const fileName = remotePath.split('/')[1];
    if (!fileName) throw new Error('La ruta remota del plano no tiene el formato esperado.');
    const extension = fileName.split('.').pop()?.toLowerCase();
    if (!extension) throw new Error('La ruta remota del plano no tiene el formato esperado.');

    if (Platform.OS === 'web') {
      const response = await fetch(signedUrl);
      if (!response.ok) {
        throw new Error(`La descarga del plano respondió con estado ${response.status}.`);
      }
      const blob = await response.blob();
      if (blob.size <= 0 || blob.size > MAX_MAPA_IMAGE_BYTES) {
        throw new Error('El archivo descargado no tiene un tamaño válido.');
      }
      const mimeType = mimeTypeForMapUri(remotePath);
      const fileName = remotePath.split('/')[1];
      if (!fileName) throw new Error('La ruta remota del plano no tiene el formato esperado.');
      if (blob.type && blob.type !== mimeType) {
        throw new Error('El tipo MIME del plano descargado no coincide con su extensión.');
      }
      return blobToPersistentDataUri(blob, mimeType, fileName);
    }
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

async function copyWebImageToPersistentUri(
  image: ImagenMapaSeleccionada,
  localFileName: string,
): Promise<string> {
  const response = await fetch(image.uri);
  if (!response.ok) {
    throw new Error(`No se pudo leer la imagen seleccionada (estado ${response.status}).`);
  }
  const blob = await response.blob();
  if (blob.size <= 0 || blob.size > MAX_MAPA_IMAGE_BYTES) {
    throw new Error('El plano no puede superar los 5 MB y debe contener datos.');
  }
  if (blob.type && blob.type !== image.mimeType) {
    throw new Error('El formato real de la imagen no coincide con su tipo MIME.');
  }
  return blobToPersistentDataUri(
    blob,
    image.mimeType!,
    localFileName.split('/').pop() ?? 'plano',
  );
}

async function blobToPersistentDataUri(blob: Blob, mimeType: string, fileName: string): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${mimeType};name=${fileName};base64,${btoa(binary)}`;
}

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
