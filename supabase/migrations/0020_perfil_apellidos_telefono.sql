-- Perfil de usuario: apellidos y teléfono.
--
-- El registro pide nombre, apellidos, correo y teléfono, y cada persona los cambia en «Perfil».
-- Quien te ha escaneado (un lead tuyo activo) ve tu nombre y apellidos; tu correo y tu teléfono
-- solo si tienes `compartir_contacto` (activado por defecto), igual que la empresa y el LinkedIn.
--
-- La política `users_select` deja leer todas las filas a cualquier cuenta: por eso el teléfono
-- no se puede leer desde la API. El SELECT de `users` pasa a ser por columnas (todas menos
-- `telefono`) y el teléfono solo sale por `mi_perfil()` (el propio) y `contactos_de_mis_leads`.
--
-- Aplicar después de la 0019. Verificación: verificacion/15_perfil.sql.

BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS apellidos varchar(100),
  ADD COLUMN IF NOT EXISTS telefono varchar(16);

-- Teléfono normalizado por la app: «+» opcional y de 9 a 15 cifras (E.164).
ALTER TABLE public.users
  ADD CONSTRAINT users_telefono_formato CHECK (telefono IS NULL OR telefono ~ '^\+?[0-9]{9,15}$');

-- El teléfono no se lee desde la API.
REVOKE SELECT ON public.users FROM authenticated, anon;
GRANT SELECT (id, name, apellidos, email, role, company, linkedin_url, compartir_contacto,
              created_at, updated_at, deleted_at)
  ON public.users TO authenticated;

-- Alta: nombre, apellidos y teléfono llegan en los metadatos del registro. Un teléfono que no
-- cumple el formato se ignora para no impedir el alta (la app ya lo valida).
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_telefono text := NULLIF(trim(NEW.raw_user_meta_data->>'telefono'), '');
BEGIN
  INSERT INTO users (id, name, apellidos, telefono, email, role)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''), split_part(NEW.email, '@', 1)),
    left(NULLIF(trim(NEW.raw_user_meta_data->>'apellidos'), ''), 100),
    CASE WHEN v_telefono ~ '^\+?[0-9]{9,15}$' THEN v_telefono END,
    NEW.email,
    'USER'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- Perfil propio, con el teléfono.
CREATE OR REPLACE FUNCTION public.mi_perfil()
RETURNS TABLE (name text, apellidos text, email text, telefono text, compartir_contacto boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.name::text, u.apellidos::text, u.email::text, u.telefono::text, u.compartir_contacto
  FROM public.users u
  WHERE u.id = auth.uid()
$$;

-- Cambia el tipo de resultado: hay que borrarla antes.
DROP FUNCTION IF EXISTS public.contactos_de_mis_leads(uuid);
CREATE FUNCTION public.contactos_de_mis_leads(p_evento_id uuid)
RETURNS TABLE (
  scanned_user_id uuid, name text, apellidos text, company text, linkedin_url text,
  email text, telefono text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id,
         u.name::text,
         u.apellidos::text,
         CASE WHEN u.compartir_contacto THEN u.company::text END,
         CASE WHEN u.compartir_contacto THEN u.linkedin_url::text END,
         CASE WHEN u.compartir_contacto THEN u.email::text END,
         CASE WHEN u.compartir_contacto THEN u.telefono::text END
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

REVOKE EXECUTE ON FUNCTION public.mi_perfil(), public.contactos_de_mis_leads(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mi_perfil(), public.contactos_de_mis_leads(uuid) TO authenticated;

COMMIT;
