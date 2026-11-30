BEGIN;

-- Mapa por evento: las zonas ya existentes se asocian al evento de sus estands cuando
-- estos apuntan a una única pertenencia inequívoca.
ALTER TABLE zones ADD COLUMN IF NOT EXISTS evento_id UUID REFERENCES eventos(id) ON DELETE CASCADE;
ALTER TABLE zones ADD COLUMN IF NOT EXISTS map_x FLOAT;
ALTER TABLE zones ADD COLUMN IF NOT EXISTS map_y FLOAT;
CREATE INDEX IF NOT EXISTS idx_zones_evento_id ON zones(evento_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.zones'::regclass
      AND conname = 'zones_evento_id_fkey'
  ) THEN
    ALTER TABLE zones
      ADD CONSTRAINT zones_evento_id_fkey
      FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE CASCADE;
  END IF;
END $$;

UPDATE zones AS zone
SET evento_id = linked.evento_id
FROM (
  SELECT zone_id, MIN(evento_id::text)::uuid AS evento_id
  FROM stands
  WHERE zone_id IS NOT NULL AND evento_id IS NOT NULL
  GROUP BY zone_id
  HAVING COUNT(DISTINCT evento_id) = 1
) AS linked
WHERE zone.id = linked.zone_id AND zone.evento_id IS NULL;

DO $$
BEGIN
  CREATE TYPE notification_type AS ENUM (
    'ORGANIZATION_NOTICE',
    'SCHEDULE_CHANGE',
    'CAPACITY_ALERT'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  evento_id UUID REFERENCES eventos(id) ON DELETE CASCADE,
  recipient_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  type notification_type NOT NULL,
  title VARCHAR(120) NOT NULL,
  content TEXT NOT NULL,
  related_zone_id UUID REFERENCES zones(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_notifications_evento_created
  ON notifications(evento_id, created_at DESC);

CREATE TABLE IF NOT EXISTS device_push_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expo_push_token VARCHAR(255) NOT NULL,
  platform VARCHAR(20) NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  UNIQUE (user_id, expo_push_token)
);

DROP TRIGGER IF EXISTS trg_notifications_updated_at ON notifications;
CREATE TRIGGER trg_notifications_updated_at
BEFORE INSERT OR UPDATE ON notifications
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_device_push_tokens_updated_at ON device_push_tokens;
CREATE TRIGGER trg_device_push_tokens_updated_at
BEFORE INSERT OR UPDATE ON device_push_tokens
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE OR REPLACE FUNCTION puede_gestionar_evento(p_evento_id UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT es_organizador(p_evento_id) OR EXISTS (
    SELECT 1
    FROM evento_miembros
    WHERE evento_id = p_evento_id
      AND user_id = auth.uid()
      AND rol = 'STAFF'
      AND deleted_at IS NULL
  );
$$;
REVOKE EXECUTE ON FUNCTION puede_gestionar_evento(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION puede_gestionar_evento(uuid) TO authenticated;

ALTER TABLE zones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS zones_select ON zones;
DROP POLICY IF EXISTS zones_insert ON zones;
DROP POLICY IF EXISTS zones_update ON zones;
CREATE POLICY zones_select ON zones FOR SELECT TO authenticated
  USING (evento_id IS NOT NULL AND (es_organizador(evento_id) OR es_miembro(evento_id)));
CREATE POLICY zones_insert ON zones FOR INSERT TO authenticated
  WITH CHECK (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id));
CREATE POLICY zones_update ON zones FOR UPDATE TO authenticated
  USING (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id))
  WITH CHECK (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id));

ALTER TABLE stands ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS stands_insert ON stands;
DROP POLICY IF EXISTS stands_update ON stands;
CREATE POLICY stands_insert ON stands FOR INSERT TO authenticated
  WITH CHECK (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id));
CREATE POLICY stands_update ON stands FOR UPDATE TO authenticated
  USING (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id))
  WITH CHECK (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id));

ALTER TABLE access_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS access_logs_select ON access_logs;
CREATE POLICY access_logs_select ON access_logs FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM zones
      WHERE zones.id = access_logs.zone_id
        AND (es_organizador(zones.evento_id) OR es_miembro(zones.evento_id))
    )
  );
REVOKE SELECT ON TABLE public.access_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, zone_id, action, "timestamp", created_at, updated_at, deleted_at)
  ON TABLE public.access_logs TO authenticated;

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notifications_select ON notifications;
DROP POLICY IF EXISTS notifications_insert ON notifications;
DROP POLICY IF EXISTS notifications_update ON notifications;
CREATE POLICY notifications_select ON notifications FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      recipient_user_id = auth.uid()
      OR (evento_id IS NULL AND recipient_user_id IS NULL)
      OR (
        evento_id IS NOT NULL
        AND (es_organizador(evento_id) OR es_miembro(evento_id))
      )
    )
  );
CREATE POLICY notifications_insert ON notifications FOR INSERT TO authenticated
  WITH CHECK (
    evento_id IS NOT NULL
    AND recipient_user_id IS NULL
    AND puede_gestionar_evento(evento_id)
  );
CREATE POLICY notifications_update ON notifications FOR UPDATE TO authenticated
  USING (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id))
  WITH CHECK (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id));

ALTER TABLE device_push_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS device_push_tokens_select ON device_push_tokens;
DROP POLICY IF EXISTS device_push_tokens_insert ON device_push_tokens;
DROP POLICY IF EXISTS device_push_tokens_update ON device_push_tokens;
DROP POLICY IF EXISTS device_push_tokens_delete ON device_push_tokens;
CREATE POLICY device_push_tokens_select ON device_push_tokens FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY device_push_tokens_insert ON device_push_tokens FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
CREATE POLICY device_push_tokens_update ON device_push_tokens FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY device_push_tokens_delete ON device_push_tokens FOR DELETE TO authenticated
  USING (user_id = auth.uid());

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'access_logs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.access_logs;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END $$;

COMMIT;
