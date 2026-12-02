import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockFiles = new Map<string, string>();
let mockFailCopy = false;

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

import { eventMapFileStorage } from '../../src/database/eventMapFileStorage';

describe('eventMapFileStorage', () => {
  beforeEach(() => {
    mockFiles.clear();
    mockFailCopy = false;
  });

  it('copia el plano al directorio persistente de documentos con extensión según MIME', async () => {
    mockFiles.set('file:///cache/source.webp', 'image');

    const uri = await eventMapFileStorage.copyToDocuments(
      { uri: 'file:///cache/source.webp', mimeType: 'image/webp', sizeBytes: 1200 },
      'event-1',
    );

    expect(uri).toBe('file:///documents/mapa-event-1.webp');
    expect(mockFiles.get(uri)).toBe('image');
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
});
