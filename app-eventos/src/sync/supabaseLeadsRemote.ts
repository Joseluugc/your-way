import type { ContactoRemoto, LeadRemotePort, LeadRemoto } from '../domain/b2b/syncLeads';
import { supabase } from '../lib/supabase';
import { esTextoNulable, filtroDesdeCursor } from './bajadaIncremental';

/**
 * Adaptador Supabase de los leads (Spec 15). Usa la RLS de la 0018 y la RPC
 * `contactos_de_mis_leads` de la 0019:
 * - subir: `INSERT … ON CONFLICT (id) DO NOTHING`. Nunca envía `created_at` ni `updated_at`.
 * - bajar: los leads propios del evento (la RLS solo da los de quien escanea), también los
 *   borrados, ordenados por `(updated_at, id)`.
 * - contactos: nombre y apellidos siempre; empresa, LinkedIn, correo y teléfono solo si la persona
 *   escaneada los comparte (0020). Sin la 0020 la RPC no trae apellidos, correo ni teléfono.
 */
export const supabaseLeadsRemote: LeadRemotePort = {
  async insertar(lead) {
    const { error } = await supabase.from('leads').upsert(
      {
        id: lead.id,
        evento_id: lead.eventoId,
        scanner_user_id: lead.scannerUserId,
        scanned_user_id: lead.scannedUserId,
        tag_uid: lead.tagUid,
        scanned_at: lead.scannedAt,
      },
      { onConflict: 'id', ignoreDuplicates: true },
    );
    return error;
  },

  async paginaDelEvento(eventoId, desde, limite) {
    let query = supabase
      .from('leads')
      .select('id, evento_id, scanner_user_id, scanned_user_id, tag_uid, scanned_at, updated_at, deleted_at')
      .eq('evento_id', eventoId)
      .order('updated_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(limite);
    if (desde) query = query.or(filtroDesdeCursor(desde));
    const { data, error } = await query;
    if (error) return { filas: null, error };

    const filas: LeadRemoto[] = [];
    for (const row of (data ?? []) as unknown[]) {
      const lead = aLeadRemoto(row);
      if (!lead) return { filas: null, error: { message: 'Un lead remoto no tiene el formato esperado.' } };
      filas.push(lead);
    }
    return { filas, error: null };
  },

  async contactos(eventoId) {
    const { data, error } = await supabase.rpc('contactos_de_mis_leads', { p_evento_id: eventoId });
    if (error) return { contactos: null, error };
    const contactos: ContactoRemoto[] = [];
    for (const row of (data ?? []) as unknown[]) {
      const contacto = aContactoRemoto(row);
      if (contacto) contactos.push(contacto);
    }
    return { contactos, error: null };
  },
};

function aLeadRemoto(value: unknown): LeadRemoto | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    typeof row.scanner_user_id !== 'string' ||
    typeof row.scanned_user_id !== 'string' ||
    typeof row.evento_id !== 'string' ||
    typeof row.scanned_at !== 'string' ||
    typeof row.updated_at !== 'string' ||
    // Los leads anteriores a la 0018 quedaron borrados y pueden no tener pulsera.
    !esTextoNulable(row.tag_uid) ||
    !esTextoNulable(row.deleted_at)
  ) {
    return null;
  }
  return {
    id: row.id,
    eventoId: row.evento_id,
    scannerUserId: row.scanner_user_id,
    scannedUserId: row.scanned_user_id,
    tagUid: row.tag_uid,
    scannedAt: row.scanned_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

function aContactoRemoto(value: unknown): ContactoRemoto | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.scanned_user_id !== 'string' ||
    typeof row.name !== 'string' ||
    !esTextoNulable(row.company) ||
    !esTextoNulable(row.linkedin_url)
  ) {
    return null;
  }
  return {
    scannedUserId: row.scanned_user_id,
    nombre: row.name,
    apellidos: textoOpcional(row.apellidos),
    empresa: row.company,
    linkedinUrl: row.linkedin_url,
    email: textoOpcional(row.email),
    telefono: textoOpcional(row.telefono),
  };
}

/** Columna de la 0020: falta si el servidor aún tiene la RPC de la 0019. */
function textoOpcional(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}
