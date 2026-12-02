-- Spec 11: event configuration is editable only while the organizer's event is active.
BEGIN;

DROP POLICY IF EXISTS eventos_update ON public.eventos;
CREATE POLICY eventos_update ON public.eventos FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    AND organizador_id = auth.uid()
    AND deleted_at IS NULL
    AND finalizado_at IS NULL
  )
  WITH CHECK (
    public.is_admin()
    AND organizador_id = auth.uid()
    AND (deleted_at IS NOT NULL OR finalizado_at IS NULL)
  );

COMMIT;
