-- Spec 15: pulseras personales y contactos B2B (tablas y RLS).
--
-- nfc_tags:
--   · evento_id: el de la membresía para las pulseras y el del estand o la sala para los puntos
--     fijos (lo fija un trigger si el cliente no lo envía).
--   · Unicidad por evento: un UID físico (normalizado) tiene como mucho una etiqueta activa en
--     cada evento, y cada miembro como mucho una pulsera activa por evento. Una pulsera puede
--     vincularse en otro evento.
--   · RLS: cada persona vincula solo su propia pulsera (user_id = auth.uid()) en un evento del que
--     es miembro activo; los miembros y el organizador leen las etiquetas de su evento; los puntos
--     fijos los gestiona quien puede gestionar el evento. Una pulsera no se reasigna: solo se libera
--     (deleted_at). Sin DELETE.
--
-- leads:
--   · evento_id y tag_uid (UID de la pulsera leída). Un contacto por pareja y evento.
--   · RLS: solo se inserta como quien escanea, siendo miembro activo del evento, con un escaneado
--     que también lo es y cuya pulsera era la leída; cada uno lee solo sus leads. Sin UPDATE ni
--     DELETE (borrado lógico desde el servidor).
--
-- Aplicar después de la 0017. Verificación: verificacion/13_pulseras_y_leads.sql.

BEGIN;

-- ── 1. nfc_tags: evento ─────────────────────────────────────────────────

-- UID en hexadecimal, en mayúsculas y sin separadores (el seed los guarda con ':').
CREATE OR REPLACE FUNCTION public.normalizar_uid(p_uid text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT upper(regexp_replace(coalesce(p_uid, ''), '[^0-9A-Fa-f]', '', 'g'))
$$;

ALTER TABLE public.nfc_tags
  ADD COLUMN IF NOT EXISTS evento_id uuid REFERENCES public.eventos(id) ON DELETE CASCADE;

UPDATE public.nfc_tags t SET evento_id = s.evento_id
  FROM public.stands s
  WHERE t.type = 'STAND_POINT' AND t.stand_id = s.id AND t.evento_id IS NULL;
UPDATE public.nfc_tags t SET evento_id = z.evento_id
  FROM public.zones z
  WHERE t.type = 'ZONE_CHECKPOINT' AND t.zone_id = z.id AND t.evento_id IS NULL;
UPDATE public.nfc_tags t SET evento_id = m.evento_id
  FROM public.evento_miembros m
  WHERE t.type = 'USER_WRISTBAND' AND t.user_id = m.user_id AND m.deleted_at IS NULL
    AND t.evento_id IS NULL;

-- Las etiquetas activas sin evento o con un destino incoherente quedan borradas.
UPDATE public.nfc_tags SET deleted_at = now()
WHERE deleted_at IS NULL AND (
  evento_id IS NULL
  OR NOT (
    (type = 'USER_WRISTBAND'  AND user_id  IS NOT NULL AND stand_id IS NULL AND zone_id IS NULL) OR
    (type = 'STAND_POINT'     AND stand_id IS NOT NULL AND user_id  IS NULL AND zone_id IS NULL) OR
    (type = 'ZONE_CHECKPOINT' AND zone_id  IS NOT NULL AND user_id  IS NULL AND stand_id IS NULL)
  )
);

-- Si dos etiquetas activas comparten UID en un evento (o un miembro tiene dos pulseras), se
-- conserva la más antigua.
UPDATE public.nfc_tags t SET deleted_at = now()
WHERE t.deleted_at IS NULL AND EXISTS (
  SELECT 1 FROM public.nfc_tags o
  WHERE o.deleted_at IS NULL AND o.id <> t.id AND o.evento_id = t.evento_id
    AND (o.created_at, o.id) < (t.created_at, t.id)
    AND (
      public.normalizar_uid(o.uid) = public.normalizar_uid(t.uid)
      OR (o.type = 'USER_WRISTBAND' AND t.type = 'USER_WRISTBAND' AND o.user_id = t.user_id)
    )
);

ALTER TABLE public.nfc_tags DROP CONSTRAINT IF EXISTS nfc_tags_uid_key;
ALTER TABLE public.nfc_tags DROP CONSTRAINT IF EXISTS nfc_tags_activa_completa;
ALTER TABLE public.nfc_tags ADD CONSTRAINT nfc_tags_activa_completa CHECK (
  deleted_at IS NOT NULL OR (
    evento_id IS NOT NULL AND (
      (type = 'USER_WRISTBAND'  AND user_id  IS NOT NULL AND stand_id IS NULL AND zone_id IS NULL) OR
      (type = 'STAND_POINT'     AND stand_id IS NOT NULL AND user_id  IS NULL AND zone_id IS NULL) OR
      (type = 'ZONE_CHECKPOINT' AND zone_id  IS NOT NULL AND user_id  IS NULL AND stand_id IS NULL)
    )
  )
);

-- Un UID físico, una sola etiqueta activa por evento.
CREATE UNIQUE INDEX IF NOT EXISTS nfc_tags_uid_por_evento
  ON public.nfc_tags (evento_id, public.normalizar_uid(uid)) WHERE deleted_at IS NULL;
-- Un miembro, una sola pulsera activa por evento.
CREATE UNIQUE INDEX IF NOT EXISTS nfc_tags_pulsera_por_miembro
  ON public.nfc_tags (evento_id, user_id)
  WHERE type = 'USER_WRISTBAND' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_nfc_tags_evento_id ON public.nfc_tags (evento_id);

-- ── 2. nfc_tags: triggers ───────────────────────────────────────────────

-- El evento de un punto fijo es el de su estand o su sala. El de una pulsera sin evento, el de
-- la membresía activa de su dueño (un usuario está en un solo evento a la vez).
CREATE OR REPLACE FUNCTION public.fijar_evento_nfc_tag() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.type = 'STAND_POINT' THEN
    SELECT s.evento_id INTO NEW.evento_id FROM public.stands s WHERE s.id = NEW.stand_id;
  ELSIF NEW.type = 'ZONE_CHECKPOINT' THEN
    SELECT z.evento_id INTO NEW.evento_id FROM public.zones z WHERE z.id = NEW.zone_id;
  ELSIF NEW.evento_id IS NULL THEN
    SELECT m.evento_id INTO NEW.evento_id FROM public.evento_miembros m
    WHERE m.user_id = NEW.user_id AND m.deleted_at IS NULL
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fijar_evento_nfc_tag() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_nfc_tags_evento ON public.nfc_tags;
CREATE TRIGGER trg_nfc_tags_evento
BEFORE INSERT OR UPDATE OF type, stand_id, zone_id, evento_id ON public.nfc_tags
FOR EACH ROW EXECUTE FUNCTION public.fijar_evento_nfc_tag();

-- Desde la API, una pulsera no se reasigna ni se reactiva: solo se libera (deleted_at). Para
-- cambiar de pulsera se libera la anterior y se vincula otra. No afecta a las RPC
-- SECURITY DEFINER ni al SQL Editor (current_user distinto de authenticated/anon).
CREATE OR REPLACE FUNCTION public.proteger_pulsera() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') OR OLD.type <> 'USER_WRISTBAND' THEN
    RETURN NEW;
  END IF;
  IF NEW.uid IS DISTINCT FROM OLD.uid
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.evento_id IS DISTINCT FROM OLD.evento_id
     OR NEW.stand_id IS DISTINCT FROM OLD.stand_id
     OR NEW.zone_id IS DISTINCT FROM OLD.zone_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Una pulsera vinculada no se modifica: libérala y vincula otra'
      USING ERRCODE = '42501';
  END IF;
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'Una pulsera liberada no se reactiva: vincúlala de nuevo'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nfc_tags_proteger_pulsera ON public.nfc_tags;
CREATE TRIGGER trg_nfc_tags_proteger_pulsera
BEFORE UPDATE ON public.nfc_tags
FOR EACH ROW EXECUTE FUNCTION public.proteger_pulsera();

-- ── 3. nfc_tags: RLS ────────────────────────────────────────────────────
-- Sustituye las políticas genéricas USING (true) de la 0003.

DROP POLICY IF EXISTS nfc_tags_select ON public.nfc_tags;
DROP POLICY IF EXISTS nfc_tags_insert ON public.nfc_tags;
DROP POLICY IF EXISTS nfc_tags_update ON public.nfc_tags;

-- Los miembros y el organizador leen las etiquetas de su evento; cada uno, sus pulseras.
CREATE POLICY nfc_tags_select ON public.nfc_tags FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR (evento_id IS NOT NULL AND (public.es_miembro(evento_id) OR public.es_organizador(evento_id)))
  );

-- Pulsera: solo la propia y en un evento del que se es miembro activo.
-- Punto fijo: solo quien gestiona el evento (STAFF o ADMIN organizador).
CREATE POLICY nfc_tags_insert ON public.nfc_tags FOR INSERT TO authenticated
  WITH CHECK (
    (type = 'USER_WRISTBAND' AND user_id = auth.uid() AND public.es_miembro(evento_id))
    OR (type <> 'USER_WRISTBAND' AND public.puede_gestionar_evento(evento_id))
  );

-- La propia pulsera (solo para liberarla, ver proteger_pulsera) o los puntos fijos del evento.
CREATE POLICY nfc_tags_update ON public.nfc_tags FOR UPDATE TO authenticated
  USING (
    (type = 'USER_WRISTBAND' AND user_id = auth.uid())
    OR (type <> 'USER_WRISTBAND' AND public.puede_gestionar_evento(evento_id))
  )
  WITH CHECK (
    (type = 'USER_WRISTBAND' AND user_id = auth.uid())
    OR (type <> 'USER_WRISTBAND' AND public.puede_gestionar_evento(evento_id))
  );

REVOKE DELETE, TRUNCATE ON public.nfc_tags FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.nfc_tags TO authenticated;

-- ── 4. leads: evento y pulsera leída ────────────────────────────────────

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS evento_id uuid REFERENCES public.eventos(id) ON DELETE CASCADE;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS tag_uid varchar(50);

-- La hora de lectura la pone el móvil sin conexión: con zona horaria, para compararla con la
-- liberación de la pulsera. Los valores antiguos se interpretan en UTC.
ALTER TABLE public.leads
  ALTER COLUMN scanned_at TYPE timestamptz USING scanned_at AT TIME ZONE 'UTC';
UPDATE public.leads SET scanned_at = created_at WHERE scanned_at IS NULL;
ALTER TABLE public.leads
  ALTER COLUMN scanned_at SET DEFAULT now(),
  ALTER COLUMN scanned_at SET NOT NULL;

-- Los leads anteriores no tienen evento ni pulsera: quedan borrados.
UPDATE public.leads SET deleted_at = now()
WHERE deleted_at IS NULL AND (evento_id IS NULL OR tag_uid IS NULL);

ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_activo_completo;
ALTER TABLE public.leads ADD CONSTRAINT leads_activo_completo CHECK (
  deleted_at IS NOT NULL OR (
    evento_id IS NOT NULL AND tag_uid IS NOT NULL
    AND scanner_user_id IS NOT NULL AND scanned_user_id IS NOT NULL
    AND scanner_user_id <> scanned_user_id
  )
);

-- El mismo contacto, una sola vez por evento.
CREATE UNIQUE INDEX IF NOT EXISTS leads_un_contacto_por_evento
  ON public.leads (evento_id, scanner_user_id, scanned_user_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_leads_evento_scanner ON public.leads (evento_id, scanner_user_id);

-- ── 5. leads: RLS ───────────────────────────────────────────────────────

-- El escaneado es miembro activo del evento y la pulsera leída (tag_uid) era la suya cuando se
-- leyó, aunque después la liberara. Solo responde a quien es miembro activo de ese evento, así
-- que no revela nada que no pueda leer ya en evento_miembros y nfc_tags.
CREATE OR REPLACE FUNCTION public.lead_valido(
  p_evento_id uuid, p_scanned_user_id uuid, p_tag_uid text, p_scanned_at timestamptz
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.es_miembro(p_evento_id)
    AND EXISTS (
      SELECT 1 FROM public.evento_miembros m
      WHERE m.evento_id = p_evento_id AND m.user_id = p_scanned_user_id AND m.deleted_at IS NULL
    )
    AND EXISTS (
      SELECT 1 FROM public.nfc_tags t
      WHERE t.type = 'USER_WRISTBAND' AND t.evento_id = p_evento_id
        AND t.user_id = p_scanned_user_id
        AND public.normalizar_uid(t.uid) = public.normalizar_uid(p_tag_uid)
        AND (t.deleted_at IS NULL OR t.deleted_at > p_scanned_at)
    )
$$;
REVOKE EXECUTE ON FUNCTION public.lead_valido(uuid, uuid, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_valido(uuid, uuid, text, timestamptz) TO authenticated;

DROP POLICY IF EXISTS leads_select ON public.leads;
DROP POLICY IF EXISTS leads_insert ON public.leads;
DROP POLICY IF EXISTS leads_update ON public.leads;

-- Cada uno lee solo los contactos que ha capturado.
CREATE POLICY leads_select ON public.leads FOR SELECT TO authenticated
  USING (scanner_user_id = auth.uid());

-- Solo como quien escanea, siendo miembro activo, con un escaneado miembro y su pulsera.
CREATE POLICY leads_insert ON public.leads FOR INSERT TO authenticated
  WITH CHECK (
    scanner_user_id = auth.uid()
    AND public.es_miembro(evento_id)
    AND public.lead_valido(evento_id, scanned_user_id, tag_uid, scanned_at)
  );

REVOKE UPDATE, DELETE, TRUNCATE ON public.leads FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.leads TO authenticated;

COMMIT;
