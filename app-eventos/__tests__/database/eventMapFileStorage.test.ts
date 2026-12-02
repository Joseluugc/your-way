import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockFiles = new Map<string, string>();
let mockFailCopy = false;
let mockSignedUrls: string[] = [];

jest.mock('../../src/lib/bytesAleatorios', () => ({
  bytesAleatorios: (cantidad: number) => new Uint8Array(cantidad),
}));

jest.mock('expo-file-system', () => {
  class MockFile {
    readonly uri: string;

    constructor(path: string | { uri: string }, name?: string) {
      this.uri =
        typeof path === 'string'
          ? path
          : `${path.uri}${path.uri.endsWith('/') ? '' : '/'}${name ?? ''}`;
    }

    get exists(): boolean {
      return mockFiles.has(this.uri);
    }

    get size(): number | null {
      return mockFiles.get(this.uri)?.length ?? null;
    }

    static async downloadFileAsync(url: string, destination: MockFile): Promise<MockFile> {
      mockSignedUrls.push(url);
      mockFiles.set(destination.uri, 'persisted-map');
      return destination;
    }

    copy(destination: MockFile): void {
      if (mockFailCopy) {
        mockFiles.set(destination.uri, 'partial');
        throw new Error('fallo de copia');
      }
      mockFiles.set(destination.uri, mockFiles.get(this.uri) ?? 'image');
    }

    delete(): void {
      mockFiles.delete(this.uri);
    }
  }

  return {
    File: MockFile,
    Paths: { document: { uri: 'file:///documents/' } },
  };
});

import {
  eventMapFileStorage,
  remoteMapPathForEvent,
} from '../../src/database/eventMapFileStorage';

describe('eventMapFileStorage', () => {
  beforeEach(() => {
    mockFiles.clear();
    mockFailCopy = false;
    mockSignedUrls = [];
  });

  it('copia el plano al directorio persistente de documentos con extensión según MIME', async () => {
    mockFiles.set('file:///cache/source.webp', 'image');

    const uri = await eventMapFileStorage.copyToDocuments(
      { uri: 'file:///cache/source.webp', mimeType: 'image/webp', sizeBytes: 1200 },
      'event-1',
    );

    expect(uri).toBe('file:///documents/mapa-event-1-00000000-0000-4000-8000-000000000000.webp');
    expect(mockFiles.get(uri)).toBe('image');
  });

  it('usa el UUID del archivo local para crear una ruta remota versionada e idempotente', () => {
    const eventId = 'e0000000-0000-4000-8000-000000000001';
    const localUri =
      `file:///documents/mapa-${eventId}-f0000000-0000-4000-8000-000000000001.jpg`;

    expect(remoteMapPathForEvent(eventId, 'image/jpeg', localUri)).toBe(
      `${eventId}/f0000000-0000-4000-8000-000000000001.jpg`,
    );
    expect(remoteMapPathForEvent(eventId, 'image/jpeg', `file:///documents/mapa-${eventId}.jpg`)).toBe(
      `${eventId}/${eventId}.jpg`,
    );
  });

  it('elimina el archivo parcial y devuelve un error explícito si falla la copia', async () => {
    mockFailCopy = true;

    await expect(
      eventMapFileStorage.copyToDocuments(
        { uri: 'file:///cache/source.png', mimeType: 'image/png', sizeBytes: 1200 },
        'event-2',
      ),
    ).rejects.toThrow('No se pudo copiar el plano al almacenamiento local (fallo de copia).');
    expect(mockFiles.has('file:///documents/mapa-event-2.png')).toBe(false);
  });

  it('descarga una URL temporal en documentos con un nombre local estable', async () => {
    const eventId = 'e0000000-0000-4000-8000-000000000001';
    const uri = await eventMapFileStorage.downloadToDocuments(
      'https://storage.invalid/signed?token=short-lived',
      eventId,
      `${eventId}/f0000000-0000-4000-8000-000000000001.webp`,
    );

    expect(uri).toBe(`file:///documents/mapa-${eventId}-remoto.webp`);
    expect(mockFiles.get(uri)).toBe('persisted-map');
    expect(mockSignedUrls).toEqual(['https://storage.invalid/signed?token=short-lived']);
  });

  it('rechaza una ruta de otro evento antes de iniciar la descarga', async () => {
    await expect(
      eventMapFileStorage.downloadToDocuments(
        'https://storage.invalid/signed',
        'e0000000-0000-4000-8000-000000000001',
        'e0000000-0000-4000-8000-000000000002/f0000000-0000-4000-8000-000000000001.jpg',
      ),
    ).rejects.toThrow('La ruta remota del plano no tiene el formato esperado.');
    expect(mockSignedUrls).toEqual([]);
  });
});
