-- Spec 11: capacidad global requerida y ruta del mapa en Storage.
-- Los eventos existentes reciben un valor inicial válido antes de imponer NOT NULL.
ALTER TABLE public.eventos
  ADD COLUMN aforo_global INTEGER;

UPDATE public.eventos
SET aforo_global = LEAST(
  2147483647::BIGINT,
  GREATEST(
    1::BIGINT,
    (
      SELECT COUNT(*)
      FROM public.evento_miembros AS miembro
      WHERE miembro.evento_id = eventos.id
        AND miembro.deleted_at IS NULL
    )
  )
)::INTEGER
WHERE aforo_global IS NULL;

ALTER TABLE public.eventos
  ALTER COLUMN aforo_global SET NOT NULL,
  ADD CONSTRAINT eventos_aforo_global_positivo CHECK (aforo_global BETWEEN 1 AND 2147483647),
  ADD COLUMN mapa_path TEXT;
