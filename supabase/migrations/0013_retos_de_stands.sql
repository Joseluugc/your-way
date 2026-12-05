-- Spec 13 / TASK-45: retos de los stands (cuestionario o minijuego) y sus intentos.
-- - stand_retos: como mucho un reto activo por stand. Lo crean y editan el STAFF del evento, el
--   ADMIN organizador y el EXHIBITOR dueño del stand (stands.owner_id). Se quita con deleted_at.
-- - reto_intentos: append-only. Cada asistente inserta los suyos; sin UPDATE ni DELETE.
-- - El reto se corrige en el móvil (sin red): el servidor no valida respuestas ni puntuaciones.
-- - evento_id (y en los intentos, stand_id) los fija un trigger: el cliente no puede falsearlos.
-- Se puede ejecutar más de una vez sin errores.
BEGIN;

-- 1. Reto de un stand.
CREATE TABLE IF NOT EXISTS public.stand_retos (
  id                    UUID PRIMARY KEY,
  evento_id             UUID NOT NULL REFERENCES public.eventos(id) ON DELETE CASCADE,
  stand_id              UUID NOT NULL REFERENCES public.stands(id),
  tipo                  TEXT NOT NULL CHECK (tipo IN ('CUESTIONARIO', 'MINIJUEGO')),
  -- CUESTIONARIO: [{ "enunciado": "...", "opciones": ["a","b"], "correcta": 0 }]
  preguntas_json        JSONB,
  aciertos_minimos      SMALLINT,
  segundos_por_pregunta SMALLINT CHECK (segundos_por_pregunta BETWEEN 5 AND 120),
  -- MINIJUEGO: id estable del catálogo de la Spec 13b (sin CHECK: un juego nuevo no obliga a migrar).
  minijuego_id          TEXT,
  puntuacion_minima     INTEGER CHECK (puntuacion_minima > 0),
  limite_segundos       SMALLINT CHECK (limite_segundos BETWEEN 10 AND 600),
  creado_por            UUID REFERENCES public.users(id) DEFAULT auth.uid(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at            TIMESTAMPTZ,
  CONSTRAINT stand_retos_tipo_coherente CHECK (
    (tipo = 'CUESTIONARIO'
       AND jsonb_typeof(preguntas_json) = 'array'
       AND jsonb_array_length(preguntas_json) BETWEEN 1 AND 10
       AND aciertos_minimos BETWEEN 1 AND jsonb_array_length(preguntas_json)
       AND minijuego_id IS NULL AND puntuacion_minima IS NULL AND limite_segundos IS NULL)
    OR
    (tipo = 'MINIJUEGO'
       AND minijuego_id IS NOT NULL AND puntuacion_minima IS NOT NULL
       AND preguntas_json IS NULL AND aciertos_minimos IS NULL AND segundos_por_pregunta IS NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS stand_retos_stand_key
  ON public.stand_retos (stand_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_stand_retos_evento ON public.stand_retos (evento_id);
ALTER TABLE public.stand_retos ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS trg_stand_retos_updated_at ON public.stand_retos;
CREATE TRIGGER trg_stand_retos_updated_at BEFORE UPDATE ON public.stand_retos
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- evento_id sale siempre del stand; el autor lo fija el servidor y no cambia; el stand tampoco.
CREATE OR REPLACE FUNCTION public.fijar_campos_stand_reto() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.stand_id := OLD.stand_id;
    NEW.creado_por := OLD.creado_por;
    NEW.created_at := OLD.created_at;
  ELSE
    NEW.creado_por := auth.uid();
  END IF;
  SELECT s.evento_id INTO NEW.evento_id FROM public.stands s WHERE s.id = NEW.stand_id;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fijar_campos_stand_reto() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_stand_retos_campos ON public.stand_retos;
CREATE TRIGGER trg_stand_retos_campos BEFORE INSERT OR UPDATE ON public.stand_retos
FOR EACH ROW EXECUTE FUNCTION public.fijar_campos_stand_reto();

-- 2. Intentos de los asistentes.
CREATE TABLE IF NOT EXISTS public.reto_intentos (
  id         UUID PRIMARY KEY,
  reto_id    UUID NOT NULL REFERENCES public.stand_retos(id),
  stand_id   UUID NOT NULL REFERENCES public.stands(id),
  evento_id  UUID NOT NULL REFERENCES public.eventos(id),
  user_id    UUID NOT NULL REFERENCES public.users(id) DEFAULT auth.uid(),
  resultado  TEXT NOT NULL CHECK (resultado IN ('SUPERADO', 'FALLADO', 'ABANDONADO')),
  aciertos   SMALLINT CHECK (aciertos >= 0),
  puntuacion INTEGER CHECK (puntuacion >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_reto_intentos_user_stand ON public.reto_intentos (user_id, stand_id);
CREATE INDEX IF NOT EXISTS idx_reto_intentos_evento ON public.reto_intentos (evento_id);
ALTER TABLE public.reto_intentos ENABLE ROW LEVEL SECURITY;

-- stand_id y evento_id salen siempre del reto.
CREATE OR REPLACE FUNCTION public.fijar_campos_reto_intento() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT r.stand_id, r.evento_id INTO NEW.stand_id, NEW.evento_id
  FROM public.stand_retos r WHERE r.id = NEW.reto_id;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fijar_campos_reto_intento() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reto_intentos_campos ON public.reto_intentos;
CREATE TRIGGER trg_reto_intentos_campos BEFORE INSERT ON public.reto_intentos
FOR EACH ROW EXECUTE FUNCTION public.fijar_campos_reto_intento();

-- 3. ¿Puede auth.uid() crear o editar el reto del stand? STAFF del evento, ADMIN organizador
--    (puede_gestionar_evento) o EXHIBITOR activo del evento dueño del stand. Evento sin finalizar.
CREATE OR REPLACE FUNCTION public.puede_editar_reto(p_stand_id UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.stands s
    JOIN public.eventos e ON e.id = s.evento_id
    WHERE s.id = p_stand_id
      AND s.deleted_at IS NULL
      AND e.deleted_at IS NULL
      AND e.finalizado_at IS NULL
      AND (
        public.puede_gestionar_evento(s.evento_id)
        OR (
          s.owner_id = auth.uid()
          AND EXISTS (
            SELECT 1
            FROM public.evento_miembros m
            WHERE m.evento_id = s.evento_id
              AND m.user_id = auth.uid()
              AND m.rol = 'EXHIBITOR'
              AND m.deleted_at IS NULL
          )
        )
      )
  );
$$;
REVOKE EXECUTE ON FUNCTION public.puede_editar_reto(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.puede_editar_reto(UUID) TO authenticated;

-- 4. RLS. Sin DELETE en ninguna; reto_intentos tampoco admite UPDATE.
DROP POLICY IF EXISTS stand_retos_select ON public.stand_retos;
DROP POLICY IF EXISTS stand_retos_insert ON public.stand_retos;
DROP POLICY IF EXISTS stand_retos_update ON public.stand_retos;
CREATE POLICY stand_retos_select ON public.stand_retos FOR SELECT TO authenticated
  USING (public.es_organizador(evento_id) OR public.es_miembro(evento_id));
CREATE POLICY stand_retos_insert ON public.stand_retos FOR INSERT TO authenticated
  WITH CHECK (public.puede_editar_reto(stand_id));
CREATE POLICY stand_retos_update ON public.stand_retos FOR UPDATE TO authenticated
  USING (public.puede_editar_reto(stand_id))
  WITH CHECK (public.puede_editar_reto(stand_id));

DROP POLICY IF EXISTS reto_intentos_select ON public.reto_intentos;
DROP POLICY IF EXISTS reto_intentos_insert ON public.reto_intentos;
CREATE POLICY reto_intentos_select ON public.reto_intentos FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.puede_gestionar_evento(evento_id));
CREATE POLICY reto_intentos_insert ON public.reto_intentos FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.es_miembro(evento_id));

REVOKE DELETE, TRUNCATE ON public.stand_retos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.stand_retos TO authenticated;
REVOKE UPDATE, DELETE, TRUNCATE ON public.reto_intentos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.reto_intentos TO authenticated;

COMMIT;
