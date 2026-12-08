-- Spec 05 (US-5.2): subida de las entradas y salidas del control de puertas.
--
-- El STAFF (o el ADMIN organizador) registra las entradas y salidas sin red en su móvil; al
-- sincronizar se suben aquí para que los demás móviles del staff las vean y no den por buena una
-- segunda entrada ni rechacen una salida registrada en otra puerta.
--
-- access_logs:
--   · RLS: solo inserta quien controla las puertas del evento de la sala (`controla_puertas`:
--     ADMIN organizador o STAFF activo; también con el evento finalizado, para no perder lo que se
--     registró sin red justo antes) y solo para un miembro activo de ese evento. Los registros son
--     inmutables: se quitan las políticas abiertas de INSERT/UPDATE que había en el proyecto
--     remoto (creadas a mano, no figuraban en las migraciones), sin UPDATE ni DELETE.
--   · `user_id` sigue sin poder leerse desde la API (0006): el aforo lo ven todos los miembros.
--     Quien controla las puertas lo baja con la RPC `accesos_de_evento`, por páginas en el orden
--     `(updated_at, id)`, con la hora en UTC (`timestamp` no lleva zona: se guarda en UTC).
--
-- Aplicar después de la 0021. Verificación: verificacion/17_accesos_de_puerta.sql.

BEGIN;

-- ── 1. Quién controla las puertas de un evento ──────────────────────────

CREATE OR REPLACE FUNCTION public.controla_puertas(p_evento_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.eventos e
    WHERE e.id = p_evento_id
      AND e.deleted_at IS NULL
      AND (
        (public.is_admin() AND e.organizador_id = auth.uid())
        OR EXISTS (
          SELECT 1 FROM public.evento_miembros m
          WHERE m.evento_id = e.id AND m.user_id = auth.uid()
            AND m.rol = 'STAFF' AND m.deleted_at IS NULL
        )
      )
  )
$$;
REVOKE EXECUTE ON FUNCTION public.controla_puertas(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.controla_puertas(uuid) TO authenticated;

-- La sala es de un evento cuyas puertas controla quien llama y la persona es miembro activo.
CREATE OR REPLACE FUNCTION public.acceso_registrable(p_zone_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.zones z
    WHERE z.id = p_zone_id
      AND z.evento_id IS NOT NULL
      AND public.controla_puertas(z.evento_id)
      AND EXISTS (
        SELECT 1 FROM public.evento_miembros m
        WHERE m.evento_id = z.evento_id AND m.user_id = p_user_id AND m.deleted_at IS NULL
      )
  )
$$;
REVOKE EXECUTE ON FUNCTION public.acceso_registrable(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.acceso_registrable(uuid, uuid) TO authenticated;

-- ── 2. access_logs: RLS ─────────────────────────────────────────────────

DROP POLICY IF EXISTS access_logs_insert ON public.access_logs;
DROP POLICY IF EXISTS access_logs_update ON public.access_logs;

CREATE POLICY access_logs_insert ON public.access_logs FOR INSERT TO authenticated
  WITH CHECK (
    user_id IS NOT NULL
    AND deleted_at IS NULL
    AND public.acceso_registrable(zone_id, user_id)
  );

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.access_logs FROM PUBLIC, anon, authenticated;
GRANT INSERT (id, user_id, zone_id, action, "timestamp") ON public.access_logs TO authenticated;

-- ── 3. Bajada para quien controla las puertas ───────────────────────────

CREATE OR REPLACE FUNCTION public.accesos_de_evento(
  p_evento_id uuid,
  p_desde_updated_at timestamptz DEFAULT NULL,
  p_desde_id uuid DEFAULT NULL,
  p_limite integer DEFAULT 500
) RETURNS TABLE (
  id uuid, user_id uuid, zone_id uuid, action text, "timestamp" text, updated_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.id,
         a.user_id,
         a.zone_id,
         a.action::text,
         to_char(a."timestamp", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
         a.updated_at
  FROM public.access_logs a
  JOIN public.zones z ON z.id = a.zone_id
  WHERE z.evento_id = p_evento_id
    AND a.deleted_at IS NULL
    AND public.controla_puertas(p_evento_id)
    AND (
      p_desde_updated_at IS NULL
      OR a.updated_at > p_desde_updated_at
      OR (a.updated_at = p_desde_updated_at AND a.id > p_desde_id)
    )
  ORDER BY a.updated_at, a.id
  LIMIT LEAST(GREATEST(COALESCE(p_limite, 500), 1), 1000)
$$;
REVOKE EXECUTE ON FUNCTION public.accesos_de_evento(uuid, timestamptz, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accesos_de_evento(uuid, timestamptz, uuid, integer) TO authenticated;

CREATE INDEX IF NOT EXISTS idx_access_logs_updated_id ON public.access_logs (updated_at, id);

COMMIT;
