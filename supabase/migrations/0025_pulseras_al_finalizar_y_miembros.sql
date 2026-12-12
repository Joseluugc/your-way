-- Spec 15 (TASK-66): pulseras al finalizar, privacidad de `users` y miembros para las puertas.
--
-- US-15.3: `finalizar_evento` libera, en la misma transacción, todas las pulseras activas del
--   evento. La pulsera física queda libre para otra cuenta o para otro evento; su registro NDEF
--   ya no da acceso (la puerta exige que el UID sea una pulsera activa del evento) ni crea leads
--   válidos (`lead_valido` exige que la persona escaneada siga siendo miembro activo).
--
-- US-15.5: nadie lee `company` ni `linkedin_url` de otra persona desde la API: solo salen por
--   `contactos_de_mis_leads`, que respeta `compartir_contacto`. Las filas de `users` dejan de ser
--   visibles para cualquier cuenta: solo la propia y las de quien comparte evento
--   (`comparte_evento_con`: miembro, activo o no, de un evento que organizas o del que eres
--   miembro activo, o el organizador de tu evento). La app ya no pide esas columnas.
--
-- US-15.7: `miembros_de_eventos_gestionados()` da al STAFF y al ADMIN organizador
--   (`puede_gestionar_evento`) los miembros activos de sus eventos con su rol, para que la puerta
--   los reconozca sin red. Cada evento gestionado sale al menos una vez: si no tiene miembros,
--   con `user_id` NULL, para que el móvil sepa que la lista está completa.
--
-- Aplicar después de la 0024. Verificación: verificacion/20_pulseras_al_finalizar_y_miembros.sql.

BEGIN;

-- ── 1. Liberar las pulseras al finalizar (US-15.3) ───────────────────────

CREATE OR REPLACE FUNCTION public.finalizar_evento(p_evento_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT es_organizador(p_evento_id) THEN
    RAISE EXCEPTION 'Solo el organizador puede finalizar el evento' USING ERRCODE = '42501';
  END IF;

  UPDATE eventos SET finalizado_at = COALESCE(finalizado_at, now()) WHERE id = p_evento_id;

  UPDATE evento_miembros SET deleted_at = now()
  WHERE evento_id = p_evento_id AND deleted_at IS NULL;

  UPDATE nfc_tags SET deleted_at = now()
  WHERE type = 'USER_WRISTBAND' AND evento_id = p_evento_id AND deleted_at IS NULL;
END;
$$;

-- ── 2. Privacidad de `users` (US-15.5) ───────────────────────────────────

REVOKE SELECT (company, linkedin_url) ON public.users FROM authenticated;

CREATE OR REPLACE FUNCTION public.comparte_evento_con(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.evento_miembros m
    JOIN public.eventos e ON e.id = m.evento_id
    WHERE m.user_id = p_user_id
      AND e.deleted_at IS NULL
      AND (e.organizador_id = auth.uid() OR public.es_miembro(e.id))
  )
  OR EXISTS (
    SELECT 1
    FROM public.eventos e
    WHERE e.organizador_id = p_user_id
      AND e.deleted_at IS NULL
      AND public.es_miembro(e.id)
  )
$$;
REVOKE EXECUTE ON FUNCTION public.comparte_evento_con(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.comparte_evento_con(uuid) TO authenticated;

DROP POLICY IF EXISTS users_select ON public.users;
CREATE POLICY users_select ON public.users FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.comparte_evento_con(id));

-- ── 3. Miembros de los eventos que gestiono (US-15.7) ────────────────────

CREATE OR REPLACE FUNCTION public.miembros_de_eventos_gestionados()
RETURNS TABLE (evento_id uuid, user_id uuid, name text, email text, rol user_role, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.id, u.id, u.name::text, u.email::text, m.rol, u.created_at
  FROM public.eventos e
  LEFT JOIN public.evento_miembros m ON m.evento_id = e.id AND m.deleted_at IS NULL
  LEFT JOIN public.users u ON u.id = m.user_id
  WHERE public.puede_gestionar_evento(e.id)
  ORDER BY e.id, u.id
$$;
REVOKE EXECUTE ON FUNCTION public.miembros_de_eventos_gestionados() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.miembros_de_eventos_gestionados() TO authenticated;

COMMIT;
