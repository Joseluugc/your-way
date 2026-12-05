-- Spec 12 / TASK-44: los sellos se suben desde el móvil del asistente, porque consultar_premio y
-- entregar_premio calculan el porcentaje con user_stamps del servidor.
-- - evento_id de un sello lo fija un trigger a partir del estand (como stand_ratings, 0012).
-- - RLS de user_stamps (hasta ahora SELECT, INSERT y UPDATE abiertos a cualquier autenticado):
--   · INSERT: solo la propia persona, si es miembro activo del evento del estand;
--   · SELECT: la propia persona y quien gestiona el evento;
--   · sin UPDATE ni DELETE (la trivia ya no existe: trivia_result siempre es 'SKIPPED').
-- ranking_stands, consultar_premio y entregar_premio son SECURITY DEFINER: no dependen de esta RLS.
-- Se puede ejecutar más de una vez sin errores.
BEGIN;

-- 1. evento_id sale siempre del estand.
CREATE OR REPLACE FUNCTION public.fijar_evento_user_stamp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT s.evento_id INTO NEW.evento_id FROM public.stands s WHERE s.id = NEW.stand_id;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fijar_evento_user_stamp() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_user_stamps_evento ON public.user_stamps;
CREATE TRIGGER trg_user_stamps_evento BEFORE INSERT ON public.user_stamps
FOR EACH ROW EXECUTE FUNCTION public.fijar_evento_user_stamp();

-- 2. Policies.
DROP POLICY IF EXISTS user_stamps_select ON public.user_stamps;
DROP POLICY IF EXISTS user_stamps_insert ON public.user_stamps;
DROP POLICY IF EXISTS user_stamps_update ON public.user_stamps;
CREATE POLICY user_stamps_select ON public.user_stamps FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.puede_gestionar_evento(evento_id)
         OR public.es_organizador(evento_id));
CREATE POLICY user_stamps_insert ON public.user_stamps FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.es_miembro(evento_id));

REVOKE UPDATE, DELETE, TRUNCATE ON public.user_stamps FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.user_stamps TO authenticated;

COMMIT;
