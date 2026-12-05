-- Spec 12 / TASK-41 y TASK-42: logros configurables de stands y salas.
-- - event_achievements: cero o más logros por stand o por sala (nunca de los dos). Los crean y
--   editan el STAFF del evento y el ADMIN organizador (puede_gestionar_evento), en cualquier fase.
--   Quitar uno = deleted_at (sin DELETE); borrar_stand/borrar_sala (0011) ya quitan los suyos.
-- - user_achievements admite también logros configurables (achievement_id), uno por persona.
-- - evento_id del logro lo fija un trigger a partir del stand o la sala.
-- Se puede ejecutar más de una vez sin errores.
BEGIN;

-- 1. Logros configurables.
CREATE TABLE IF NOT EXISTS public.event_achievements (
  id          UUID PRIMARY KEY,
  evento_id   UUID NOT NULL REFERENCES public.eventos(id) ON DELETE CASCADE,
  stand_id    UUID REFERENCES public.stands(id),
  zone_id     UUID REFERENCES public.zones(id),
  nombre      VARCHAR(60) NOT NULL CHECK (length(trim(nombre)) > 0),
  descripcion VARCHAR(200),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  CONSTRAINT event_achievements_un_origen CHECK ((stand_id IS NULL) <> (zone_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_event_achievements_evento ON public.event_achievements (evento_id);
CREATE INDEX IF NOT EXISTS idx_event_achievements_stand ON public.event_achievements (stand_id);
CREATE INDEX IF NOT EXISTS idx_event_achievements_zone ON public.event_achievements (zone_id);
ALTER TABLE public.event_achievements ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS trg_event_achievements_updated_at ON public.event_achievements;
CREATE TRIGGER trg_event_achievements_updated_at BEFORE UPDATE ON public.event_achievements
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- evento_id sale siempre del stand o de la sala; el origen y created_at no cambian.
CREATE OR REPLACE FUNCTION public.fijar_campos_event_achievement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.stand_id := OLD.stand_id;
    NEW.zone_id := OLD.zone_id;
    NEW.created_at := OLD.created_at;
  END IF;
  IF NEW.stand_id IS NOT NULL THEN
    SELECT s.evento_id INTO NEW.evento_id FROM public.stands s WHERE s.id = NEW.stand_id;
  ELSE
    SELECT COALESCE(z.evento_id, NEW.evento_id) INTO NEW.evento_id
    FROM public.zones z WHERE z.id = NEW.zone_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fijar_campos_event_achievement() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_event_achievements_campos ON public.event_achievements;
CREATE TRIGGER trg_event_achievements_campos BEFORE INSERT OR UPDATE ON public.event_achievements
FOR EACH ROW EXECUTE FUNCTION public.fijar_campos_event_achievement();

DROP POLICY IF EXISTS event_achievements_select ON public.event_achievements;
DROP POLICY IF EXISTS event_achievements_insert ON public.event_achievements;
DROP POLICY IF EXISTS event_achievements_update ON public.event_achievements;
CREATE POLICY event_achievements_select ON public.event_achievements FOR SELECT TO authenticated
  USING (public.es_organizador(evento_id) OR public.es_miembro(evento_id));
CREATE POLICY event_achievements_insert ON public.event_achievements FOR INSERT TO authenticated
  WITH CHECK (public.puede_gestionar_evento(evento_id));
CREATE POLICY event_achievements_update ON public.event_achievements FOR UPDATE TO authenticated
  USING (public.puede_gestionar_evento(evento_id))
  WITH CHECK (public.puede_gestionar_evento(evento_id));

REVOKE DELETE, TRUNCATE ON public.event_achievements FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.event_achievements TO authenticated;

-- 2. Logros conseguidos: insignia fija (code) o logro configurable (achievement_id).
--    El CHECK de code (0012) admite NULL; la unicidad (user_id, evento_id, code) no afecta a NULL.
ALTER TABLE public.user_achievements ALTER COLUMN code DROP NOT NULL;
ALTER TABLE public.user_achievements
  ADD COLUMN IF NOT EXISTS achievement_id UUID REFERENCES public.event_achievements(id);
ALTER TABLE public.user_achievements DROP CONSTRAINT IF EXISTS user_achievements_un_tipo;
ALTER TABLE public.user_achievements ADD CONSTRAINT user_achievements_un_tipo
  CHECK ((code IS NULL) <> (achievement_id IS NULL));
CREATE UNIQUE INDEX IF NOT EXISTS user_achievements_user_achievement_key
  ON public.user_achievements (user_id, achievement_id) WHERE achievement_id IS NOT NULL;

COMMIT;
