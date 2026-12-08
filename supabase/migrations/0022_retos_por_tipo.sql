-- Spec 17: un reto por tipo y estand, y retirada del logro demo «Invitado VIP».
--
--   · stand_retos: un estand puede tener a la vez un CUESTIONARIO y un MINIJUEGO activos.
--     stand_retos_stand_key (un reto activo por estand, 0013) pasa a stand_retos_stand_tipo_key
--     (un reto activo por estand y tipo). Un segundo reto del mismo tipo sigue dando 23505.
--   · event_achievements: borrado lógico del logro de sala «Invitado VIP» del evento demo. Los
--     logros ya conseguidos (user_achievements) se mantienen.
--
-- Aplicar después de la 0021. Verificación: verificacion/17_retos_por_tipo.sql.

BEGIN;

DROP INDEX IF EXISTS public.stand_retos_stand_key;
CREATE UNIQUE INDEX IF NOT EXISTS stand_retos_stand_tipo_key
  ON public.stand_retos (stand_id, tipo) WHERE deleted_at IS NULL;

UPDATE public.event_achievements
SET deleted_at = now()
WHERE id = 'd8000000-0000-4000-8000-000000000002' AND deleted_at IS NULL;

COMMIT;
