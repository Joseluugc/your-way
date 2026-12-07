-- Spec 15 (US-15.5): datos de contacto de los leads.
--
-- La app baja sus leads por la RLS de la 0018 y pide aquí el nombre, la empresa y el LinkedIn
-- de las personas que ha escaneado. El nombre se da siempre; la empresa y el LinkedIn solo si
-- la persona escaneada tiene `compartir_contacto` (activado por defecto). Solo responde sobre los
-- leads activos de quien llama: no revela nada de quien no ha escaneado.
--
-- Pendiente (con la tarjeta «Mi contacto» de US-15.5): `mi_contacto()` y revocar `SELECT` sobre
-- `users.company` y `users.linkedin_url`, que hoy aún pide el snapshot del mapa.
--
-- Aplicar después de la 0018. Verificación: verificacion/14_contactos_de_mis_leads.sql.

BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS compartir_contacto boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.contactos_de_mis_leads(p_evento_id uuid)
RETURNS TABLE (scanned_user_id uuid, name text, company text, linkedin_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id,
         u.name::text,
         CASE WHEN u.compartir_contacto THEN u.company::text END,
         CASE WHEN u.compartir_contacto THEN u.linkedin_url::text END
  FROM public.users u
  WHERE u.deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.evento_id = p_evento_id
        AND l.scanner_user_id = auth.uid()
        AND l.scanned_user_id = u.id
        AND l.deleted_at IS NULL
    )
$$;

REVOKE EXECUTE ON FUNCTION public.contactos_de_mis_leads(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contactos_de_mis_leads(uuid) TO authenticated;

COMMIT;
