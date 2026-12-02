import { File, Paths } from 'expo-file-system';
import {
  validarImagenMapa,
  type ImagenMapaSeleccionada,
} from '../domain/eventos/validarEventoMapa.ts';

export interface EventMapStoragePort {
  copyToDocuments(image: ImagenMapaSeleccionada, eventId: string): Promise<string>;
  delete(uri: string): Promise<void>;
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

export const eventMapFileStorage: EventMapStoragePort = {
  async copyToDocuments(image, eventId) {
    const validationError = validarImagenMapa(image);
    if (validationError) throw new Error(validationError);
    if (typeof image.mimeType !== 'string') {
      throw new Error('El plano debe estar en formato JPEG, PNG o WebP.');
    }

    const destination = new File(
      Paths.document,
      `mapa-${eventId}.${extensionForMimeType(image.mimeType)}`,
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
};

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
