import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Platform } from 'react-native';

const mockFiles = new Map<string, string>();
let mockFailCopy = false;
let mockSignedUrls: string[] = [];
const originalPlatform = Platform.OS;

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
  mimeTypeForMapUri,
  remoteMapPathForEvent,
} from '../../src/database/eventMapFileStorage';

describe('eventMapFileStorage', () => {
  beforeEach(() => {
    mockFiles.clear();
    mockFailCopy = false;
    mockSignedUrls = [];
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatform });
    jest.restoreAllMocks();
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
    expect([...mockFiles.keys()].filter((uri) => uri.includes('mapa-event-2-'))).toEqual([]);
  });

  it('copia en web a una URI persistible, sin depender de File.copy de Expo', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
    );

    const uri = await eventMapFileStorage.copyToDocuments(
      { uri: 'blob:https://localhost/seleccion', mimeType: 'image/png', sizeBytes: 3 },
      'event-3',
    );

    expect(uri).toMatch(/^data:image\/png;name=mapa-event-3-[0-9a-f-]+\.png;base64,/);
    expect(eventMapFileStorage.exists(uri)).toBe(true);
    expect(mimeTypeForMapUri(uri)).toBe('image/png');
    expect(remoteMapPathForEvent('event-3', 'image/png', uri)).toMatch(
      /^event-3\/[0-9a-f-]+\.png$/,
    );
    expect(globalThis.fetch).toHaveBeenCalledWith('blob:https://localhost/seleccion');
  });

  it('cachea una descarga privada como URI persistible en web y no conserva la signed URL', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
    const signedUrl = 'https://storage.invalid/signed?token=short-lived';
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' })),
    );

    const uri = await eventMapFileStorage.downloadToDocuments(
      signedUrl,
      'e0000000-0000-4000-8000-000000000001',
      'e0000000-0000-4000-8000-000000000001/f0000000-0000-4000-8000-000000000001.webp',
    );

    expect(uri).toMatch(/^data:image\/webp;name=f0000000-0000-4000-8000-000000000001\.webp;base64,/);
    expect(uri).not.toContain(signedUrl);
    expect(eventMapFileStorage.exists(uri)).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledWith(signedUrl);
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
