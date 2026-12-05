-- Spec 12 / TASK-42: conseguir los logros configurables de stands y salas.
-- - evento_id de un logro conseguido lo fija un trigger a partir del logro configurable.
-- - RLS de user_achievements (hasta ahora SELECT e INSERT abiertos a cualquier autenticado):
--   · insignia fija (code): solo la propia persona;
--   · logro configurable: la propia persona, si es miembro activo del evento del logro, o el STAFF
--     del evento / ADMIN organizador (puede_gestionar_evento) para un logro de sala de un miembro
--     (el ENTRY lo registra el móvil del STAFF en la puerta);
--   · lectura: la propia persona y quien gestiona el evento.
-- La unicidad (user_id, achievement_id) ya existe (0014). Sin UPDATE ni DELETE.
-- Se puede ejecutar más de una vez sin errores.
BEGIN;

-- 1. evento_id sale siempre del logro configurable.
CREATE OR REPLACE FUNCTION public.fijar_evento_user_achievement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.achievement_id IS NOT NULL THEN
    SELECT a.evento_id INTO NEW.evento_id
    FROM public.event_achievements a WHERE a.id = NEW.achievement_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fijar_evento_user_achievement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_user_achievements_evento ON public.user_achievements;
CREATE TRIGGER trg_user_achievements_evento BEFORE INSERT ON public.user_achievements
FOR EACH ROW EXECUTE FUNCTION public.fijar_evento_user_achievement();

-- 2. ¿Puede quien llama dar el logro configurable a p_user_id? SECURITY DEFINER para leer
--    evento_miembros de otra persona sin depender de su RLS.
CREATE OR REPLACE FUNCTION public.puede_dar_logro(p_user_id uuid, p_achievement_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.event_achievements a
    JOIN public.evento_miembros m
      ON m.evento_id = a.evento_id AND m.user_id = p_user_id AND m.deleted_at IS NULL
    WHERE a.id = p_achievement_id
      AND (
        p_user_id = auth.uid()
        OR (a.zone_id IS NOT NULL AND public.puede_gestionar_evento(a.evento_id))
      )
  );
$$;
REVOKE EXECUTE ON FUNCTION public.puede_dar_logro(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.puede_dar_logro(uuid, uuid) TO authenticated;

-- 3. Policies.
DROP POLICY IF EXISTS user_achievements_select ON public.user_achievements;
DROP POLICY IF EXISTS user_achievements_insert ON public.user_achievements;
CREATE POLICY user_achievements_select ON public.user_achievements FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.puede_gestionar_evento(evento_id)
         OR public.es_organizador(evento_id));
CREATE POLICY user_achievements_insert ON public.user_achievements FOR INSERT TO authenticated
  WITH CHECK (
    (achievement_id IS NULL AND user_id = auth.uid())
    OR (achievement_id IS NOT NULL AND public.puede_dar_logro(user_id, achievement_id))
  );

REVOKE UPDATE, DELETE, TRUNCATE ON public.user_achievements FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.user_achievements TO authenticated;

COMMIT;
