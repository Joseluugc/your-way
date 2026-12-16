import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import {
  getPendingMapUploads,
  getPendingMapRemovals,
  getRemoteMapEvents,
  markMapDownloaded,
  markMapDownloadPending,
  markMapRemoved,
  markMapUploaded,
  toRemoteEventoPayload,
  type Evento,
} from '../database/eventQueries';
import {
  eventMapFileStorage,
  mimeTypeForMapUri,
  remoteMapPathForEvent,
  validarRutaRemotaMapa,
  type EventMapFilePort,
} from '../database/eventMapFileStorage';
import { MAX_MAPA_IMAGE_BYTES } from '../domain/eventos/validarEventoMapa';
import { supabase } from '../lib/supabase';

export interface EventMapRemotePort {
  ensureEvent(evento: Evento): Promise<void>;
  upload(path: string, localUri: string, mimeType: string): Promise<void>;
  updateMapPath(eventId: string, path: string | null): Promise<void>;
  deleteMapObject(path: string): Promise<void>;
  createSignedUrl(path: string): Promise<string>;
}

export interface EventMapSyncPorts {
  remote: EventMapRemotePort;
  files: Pick<EventMapFilePort, 'exists' | 'delete' | 'downloadToDocuments'>;
}

const remotePort: EventMapRemotePort = {
  async ensureEvent(evento) {
    const { error } = await supabase
      .from('eventos')
      .upsert([toRemoteEventoPayload(evento)], { onConflict: 'id' });
    if (error) throw error;
  },
  async upload(path, localUri, mimeType) {
    let body: ArrayBuffer;
    if (Platform.OS === 'web' && localUri.startsWith('data:')) {
      const response = await fetch(localUri);
      if (!response.ok) throw new Error(`No se pudo leer el plano local (estado ${response.status}).`);
      const blob = await response.blob();
      // El data URI lleva `;name=…`, y `blob.type` lo conserva: solo se compara el tipo.
      const tipo = blob.type.split(';', 1)[0].trim().toLowerCase();
      if (tipo !== mimeType || blob.size <= 0 || blob.size > MAX_MAPA_IMAGE_BYTES) {
        throw new Error('El plano local no existe o supera el tamaño permitido.');
      }
      body = await blob.arrayBuffer();
    } else {
      const file = new File(localUri);
      if (!file.exists || file.size === null || file.size <= 0 || file.size > MAX_MAPA_IMAGE_BYTES) {
        throw new Error('El plano local no existe o supera el tamaño permitido.');
      }
      body = await file.arrayBuffer();
    }

    const { error } = await supabase.storage.from('event-maps').upload(path, body, {
      contentType: mimeType,
      upsert: true,
    });
    if (error) throw error;
  },
  async updateMapPath(eventId, path) {
    const { data, error } = await supabase
      .from('eventos')
      .update({ mapa_path: path })
      .eq('id', eventId)
      .select('id');
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new Error('Supabase no confirmó la actualización de la ruta del plano.');
    }
  },
  async deleteMapObject(path) {
    const { error } = await supabase.storage.from('event-maps').remove([path]);
    if (error) throw error;
  },
  async createSignedUrl(path) {
    const { data, error } = await supabase.storage.from('event-maps').createSignedUrl(path, 300);
    if (error) throw error;
    if (!data?.signedUrl) throw new Error('Supabase no devolvió una URL temporal para el plano.');
    return data.signedUrl;
  },
};

const defaultPorts: EventMapSyncPorts = {
  remote: remotePort,
  files: eventMapFileStorage,
};

/**
 * Transfiere los planos pendientes después de sincronizar los eventos. Cada URI local conserva
 * el UUID de su archivo para que los reintentos sean idempotentes y cada reemplazo renueve la ruta.
 * Solo sube o quita los planos de los eventos que organiza `adminId` (los demás, p. ej. de otra
 * cuenta que usó este móvil, los rechazaría la RLS), y el fallo de un evento no frena a los demás.
 */
export async function syncEventMaps(
  db: SQLiteDatabase,
  ports: EventMapSyncPorts = defaultPorts,
  adminId: string | null = null,
): Promise<void> {
  const fallos: unknown[] = [];
  const propio = (evento: Evento) => adminId !== null && evento.organizador_id === adminId;

  for (const evento of await getPendingMapUploads(db)) {
    const localUri = evento.mapa_local_uri;
    if (!localUri || !propio(evento)) continue;
    try {
      const mimeType = mimeTypeForMapUri(localUri);
      const remotePath = remoteMapPathForEvent(evento.id, mimeType, localUri);
      await ports.remote.ensureEvent(evento);
      await ports.remote.upload(remotePath, localUri, mimeType);
      await ports.remote.updateMapPath(evento.id, remotePath);
      const stored = await markMapUploaded(db, evento.id, evento.updated_at, localUri, remotePath);
      if (stored && evento.mapa_path && evento.mapa_path !== remotePath) {
        await ports.remote.deleteMapObject(evento.mapa_path);
      }
    } catch (error) {
      fallos.push(error);
    }
  }

  for (const evento of await getPendingMapRemovals(db)) {
    if (!propio(evento)) continue;
    try {
      const previousPath = evento.mapa_path;
      if (previousPath) {
        validarRutaRemotaMapa(evento.id, previousPath);
        await ports.remote.updateMapPath(evento.id, null);
      }
      const stored = await markMapRemoved(db, evento.id, evento.updated_at, previousPath);
      if (stored && previousPath) {
        await ports.remote.deleteMapObject(previousPath);
      }
    } catch (error) {
      fallos.push(error);
    }
  }

  for (const evento of await getRemoteMapEvents(db)) {
    const remotePath = evento.mapa_path;
    if (!remotePath) continue;
    try {
      validarRutaRemotaMapa(evento.id, remotePath);
      if (evento.mapa_local_uri && ports.files.exists(evento.mapa_local_uri)) continue;

      await markMapDownloadPending(db, evento.id, remotePath);
      const signedUrl = await ports.remote.createSignedUrl(remotePath);
      const localUri = await ports.files.downloadToDocuments(signedUrl, evento.id, remotePath);
      const stored = await markMapDownloaded(db, evento.id, remotePath, localUri);
      if (!stored) await ports.files.delete(localUri);
    } catch (error) {
      fallos.push(error);
    }
  }

  if (fallos.length > 0) throw fallos[0];
}
