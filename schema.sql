-- Esquema base de la base central (Supabase / PostgreSQL).
-- Refleja el resultado de aplicar supabase/migrations/0001 a 0025 sobre el esquema inicial.
-- Datos de la demo: supabase/seed.sql.

-- Extensión usada por el valor por defecto de `eventos.id`.
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Auditoría (Spec 06): `updated_at` lo fija siempre el servidor.
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Las 8 tablas principales llevan UUID v4 y columnas de auditoría:
--   created_at, updated_at (cursor de sincronización) y deleted_at (borrado lógico, NULL = activo).

-- 1. Usuarios y Roles
-- Rol por evento (evento_miembros.rol) y rol requerido de cada zona (Spec 09b).
CREATE TYPE user_role AS ENUM ('ATTENDEE', 'VIP', 'STAFF', 'EXHIBITOR');
-- Rol global (Spec 09b): solo un ADMIN crea eventos; quien se registra es USER.
CREATE TYPE rol_global AS ENUM ('ADMIN', 'USER');

CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    email VARCHAR(150) UNIQUE NOT NULL,
    role rol_global NOT NULL DEFAULT 'USER',
    company VARCHAR(100),
    linkedin_url VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

-- 2. Estands de Expositores (evento_id y zone_id se añaden más abajo, tras eventos y zones)
CREATE TABLE stands (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
    map_x FLOAT NOT NULL,
    map_y FLOAT NOT NULL,
    creado_por UUID REFERENCES users(id) DEFAULT auth.uid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

-- 3. Zonas y Control de Aforo
CREATE TABLE zones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    max_capacity INT NOT NULL,
    current_capacity INT DEFAULT 0,
    required_role user_role DEFAULT 'ATTENDEE',
    evento_id UUID,
    map_x FLOAT,
    map_y FLOAT,
    area_json JSONB
        CHECK (
          CASE
            WHEN area_json IS NULL THEN true
            WHEN jsonb_typeof(area_json) <> 'array' THEN false
            ELSE jsonb_array_length(area_json) BETWEEN 3 AND 20
          END
        ),
    creado_por UUID REFERENCES users(id) DEFAULT auth.uid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

-- 4. Hardware NFC (Pulseras, Estands y Puertas)
--    `id` es la clave primaria; `uid` es el UID físico de la etiqueta (clave natural).
CREATE TYPE nfc_type AS ENUM ('USER_WRISTBAND', 'STAND_POINT', 'ZONE_CHECKPOINT');

CREATE TABLE nfc_tags (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    uid VARCHAR(50) NOT NULL,
    type nfc_type NOT NULL,
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    stand_id UUID REFERENCES stands(id) ON DELETE CASCADE,
    zone_id UUID REFERENCES zones(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ,
    CONSTRAINT nfc_tags_pkey PRIMARY KEY (id),
    CONSTRAINT nfc_tags_uid_key UNIQUE (uid)  -- sustituida por la unicidad por evento (sección 21, 0018)
);
-- nfc_tags: evento_id, unicidad por evento, triggers y RLS en la sección 21 (0018).

-- 5. Transaccional: Sellos de Gamificación
CREATE TABLE stamps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    stand_id UUID REFERENCES stands(id) ON DELETE CASCADE,
    scanned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ,
    CONSTRAINT unique_user_stand_stamp UNIQUE (user_id, stand_id)
);

-- 6. Transaccional: Valoraciones de Estands
CREATE TABLE ratings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    stand_id UUID REFERENCES stands(id) ON DELETE CASCADE,
    score INT CHECK (score BETWEEN 1 AND 5),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

-- 7. Transaccional: Intercambio de Contactos P2B / P2P
CREATE TABLE leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scanner_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    scanned_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    scanned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,  -- timestamptz NOT NULL desde la 0018
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);
-- leads: evento_id, tag_uid, un contacto por evento y RLS en la sección 21 (0018).

-- 8. Transaccional: Logs de Aforo por Zona
CREATE TYPE access_action AS ENUM ('ENTRY', 'EXIT');

CREATE TABLE access_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    zone_id UUID REFERENCES zones(id) ON DELETE CASCADE,
    action access_action NOT NULL,
    timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ
);

-- 9. Tabla Eventos (agenda del evento; espejo de la tabla local SQLite `eventos`)
CREATE TABLE eventos (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    titulo VARCHAR(200) NOT NULL,
    fecha_inicio TIMESTAMPTZ NOT NULL,
    fecha_fin TIMESTAMPTZ NOT NULL,
    ubicacion VARCHAR(255) NOT NULL,
    descripcion TEXT,
    codigo VARCHAR(12) UNIQUE,  -- Spec 08: código de asistentes para unirse (NULL = sin código)
    codigo_staff VARCHAR(12) UNIQUE,  -- Spec 09b: código de staff para unirse
    organizador_id UUID REFERENCES users(id),  -- Spec 09b: ADMIN que lo creó
    aforo_global INTEGER NOT NULL CHECK (aforo_global BETWEEN 1 AND 2147483647),  -- Spec 11: capacidad total del evento
    mapa_path TEXT,  -- Spec 11: ruta del plano privado en Supabase Storage
    finalizado_at TIMESTAMPTZ,  -- Spec 09b: NULL = activo
    abierto_at TIMESTAMPTZ,  -- Spec 12: NULL = en preparación
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ,
    CONSTRAINT eventos_rango_fechas CHECK (fecha_fin > fecha_inicio)
);

CREATE INDEX idx_eventos_fecha_inicio ON eventos(fecha_inicio);
CREATE INDEX idx_eventos_updated_at ON eventos(updated_at);
-- Un ADMIN tiene como máximo un evento activo (Spec 09b).
CREATE UNIQUE INDEX eventos_un_activo_por_admin ON eventos (organizador_id)
  WHERE finalizado_at IS NULL AND deleted_at IS NULL;

ALTER TABLE zones
  ADD CONSTRAINT zones_evento_id_fkey
  FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE CASCADE;
CREATE INDEX idx_zones_evento_id ON zones(evento_id);

-- Sync (Spec 07): trigger y RLS en supabase/migrations/0001_eventos_sync.sql
CREATE FUNCTION set_eventos_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_eventos_updated_at
BEFORE INSERT OR UPDATE ON eventos
FOR EACH ROW EXECUTE FUNCTION set_eventos_updated_at();

-- RLS por organizador y pertenencia: policies en la sección 12 (Spec 09b), tras evento_miembros.
ALTER TABLE eventos ENABLE ROW LEVEL SECURITY;

-- Estand → evento (Spec 03; asegurado en 0003_core_audit.sql)
ALTER TABLE stands ADD COLUMN evento_id UUID REFERENCES eventos(id) ON DELETE SET NULL;
CREATE INDEX idx_stands_evento_id ON stands(evento_id);

-- Sincronización de las 8 tablas principales (Spec 06, 0003_core_audit.sql):
-- trigger de updated_at, índice del cursor y RLS (SELECT, INSERT, UPDATE; sin DELETE).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'nfc_tags', 'stands', 'zones', 'stamps', 'ratings', 'leads', 'access_logs'
  ]
  LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I '
      'FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
      'trg_' || t || '_updated_at', t
    );
    EXECUTE format('CREATE INDEX %I ON %I (updated_at)', 'idx_' || t || '_updated_at', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR SELECT TO authenticated USING (true)', t || '_select', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR INSERT TO authenticated WITH CHECK (true)', t || '_insert', t
    );
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR UPDATE TO authenticated USING (true) WITH CHECK (true)',
      t || '_update', t
    );
  END LOOP;
END;
$$;

-- 10. Tabla de Notificaciones
CREATE TYPE notification_type AS ENUM (
    'ORGANIZATION_NOTICE',
    'SCHEDULE_CHANGE',
    'CAPACITY_ALERT'
);

CREATE TABLE notifications (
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

CREATE INDEX idx_notifications_evento_created ON notifications(evento_id, created_at DESC);

CREATE TABLE device_push_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expo_push_token VARCHAR(255) NOT NULL,
    platform VARCHAR(20) NOT NULL CHECK (platform IN ('android', 'ios', 'web')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ,
    UNIQUE (user_id, expo_push_token)
);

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

-- 11. Gamificación, pasaporte digital y valoración (Spec 04)
-- Migración: supabase/migrations/0002_gamification.sql (allí también se copian stamps/ratings).
-- Estand → sala que contiene su coordenada; NULL cuando está suelto.
ALTER TABLE stands ADD COLUMN zone_id UUID REFERENCES zones(id) ON DELETE SET NULL;
CREATE INDEX idx_stands_zone_id ON stands(zone_id);

-- Facciones del evento (las crea la organización; el cliente solo las descarga).
CREATE TABLE factions (
    id UUID PRIMARY KEY,
    evento_id UUID NOT NULL REFERENCES eventos(id) ON DELETE CASCADE,
    name VARCHAR(60) NOT NULL,
    color_hex CHAR(7) NOT NULL CHECK (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
    CONSTRAINT factions_evento_name_key UNIQUE (evento_id, name)
);

CREATE TABLE attendee_factions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    evento_id UUID NOT NULL REFERENCES eventos(id) ON DELETE CASCADE,
    faction_id UUID NOT NULL REFERENCES factions(id),
    assigned_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT attendee_factions_user_evento_key UNIQUE (user_id, evento_id)
);
CREATE INDEX idx_attendee_factions_faction_id ON attendee_factions(faction_id);

CREATE TABLE stand_trivia (
    id UUID PRIMARY KEY,
    stand_id UUID NOT NULL UNIQUE REFERENCES stands(id) ON DELETE CASCADE,
    question VARCHAR(200) NOT NULL CHECK (length(question) > 0),
    options_json JSONB NOT NULL
        CHECK (jsonb_typeof(options_json) = 'array' AND jsonb_array_length(options_json) = 3),
    correct_option_index SMALLINT NOT NULL CHECK (correct_option_index BETWEEN 0 AND 2),
    bonus_xp INT NOT NULL DEFAULT 50 CHECK (bonus_xp > 0)
);

CREATE TABLE user_stamps (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    stand_id UUID NOT NULL REFERENCES stands(id),
    evento_id UUID NOT NULL REFERENCES eventos(id),
    scanned_at TIMESTAMPTZ NOT NULL,
    zone_level_at_scan TEXT
        CHECK (zone_level_at_scan IN ('available', 'medium', 'full', 'unavailable')),
    applied_multiplier NUMERIC(4,2) NOT NULL CHECK (applied_multiplier >= 1),
    trivia_result TEXT NOT NULL
        CHECK (trivia_result IN ('PENDING', 'CORRECT', 'WRONG', 'TIMEOUT', 'SKIPPED')),
    trivia_answered_at TIMESTAMPTZ,
    CONSTRAINT user_stamps_user_stand_key UNIQUE (user_id, stand_id)
);
CREATE INDEX idx_user_stamps_user_evento ON user_stamps(user_id, evento_id);
CREATE INDEX idx_user_stamps_stand_id ON user_stamps(stand_id);

-- Valoraciones inmutables (sin UPDATE ni DELETE). RLS, trigger de evento_id y ranking en la
-- sección 15 (Spec 14a, 0012_valoraciones.sql).
CREATE TABLE stand_ratings (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    stand_id UUID NOT NULL REFERENCES stands(id),
    evento_id UUID NOT NULL REFERENCES eventos(id),  -- Spec 14a: lo fija un trigger desde el stand
    stars SMALLINT NOT NULL CHECK (stars BETWEEN 1 AND 5),
    created_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT stand_ratings_user_stand_key UNIQUE (user_id, stand_id)
);
CREATE INDEX idx_stand_ratings_stand_id ON stand_ratings(stand_id);
CREATE INDEX idx_stand_ratings_evento ON stand_ratings(evento_id);

-- Libro mayor append-only: sin policies de UPDATE ni DELETE.
CREATE TABLE xp_transactions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    faction_id UUID REFERENCES factions(id),
    evento_id UUID NOT NULL REFERENCES eventos(id),
    source_type TEXT NOT NULL
        CHECK (source_type IN ('STAMP', 'TRIVIA', 'RATING', 'ACHIEVEMENT', 'ROULETTE')),
    reference_id UUID NOT NULL,
    base_xp INT NOT NULL CHECK (base_xp > 0),
    multiplier NUMERIC(4,2) NOT NULL CHECK (multiplier >= 1),
    final_xp INT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT xp_transactions_source_reference_key UNIQUE (source_type, reference_id)
);
CREATE INDEX idx_xp_transactions_user_evento ON xp_transactions(user_id, evento_id);
CREATE INDEX idx_xp_transactions_faction_id ON xp_transactions(faction_id);

CREATE TABLE user_achievements (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    evento_id UUID NOT NULL REFERENCES eventos(id),
    -- CRITICO_* (Spec 14b, 0012); EXPERT_CRITIC solo para filas históricas.
    -- NULL si es un logro configurable de stand o sala (achievement_id, 0014).
    code TEXT
        CONSTRAINT user_achievements_code_check
        CHECK (code IN ('EARLY_BIRD', 'EXPERT_CRITIC', 'SPEEDRUNNER',
                        'CRITICO_BRONCE', 'CRITICO_PLATA', 'CRITICO_ORO')),
    -- FK a event_achievements(id), añadida en la sección 17.
    achievement_id UUID,
    unlocked_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT user_achievements_user_evento_code_key UNIQUE (user_id, evento_id, code),
    CONSTRAINT user_achievements_un_tipo CHECK ((code IS NULL) <> (achievement_id IS NULL))
);

CREATE TABLE roulette_spins (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL,
    evento_id UUID NOT NULL REFERENCES eventos(id),
    trigger_stamp_count INT NOT NULL CHECK (trigger_stamp_count > 0),
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'SPUN', 'CONSUMED', 'CLAIMED')),
    reward_type TEXT
        CHECK (reward_type IN ('XP_200', 'MULTIPLIER_1_5', 'RAFFLE_TICKET', 'PHYSICAL_PRIZE')),
    spun_at TIMESTAMPTZ,
    resolved_at TIMESTAMPTZ,
    CONSTRAINT roulette_spins_status_reward_check CHECK ((status = 'PENDING') = (reward_type IS NULL)),
    CONSTRAINT roulette_spins_user_evento_trigger_key UNIQUE (user_id, evento_id, trigger_stamp_count)
);

CREATE TABLE gamification_config (
    evento_id UUID PRIMARY KEY REFERENCES eventos(id) ON DELETE CASCADE,
    spin_every_n_stamps INT NOT NULL DEFAULT 3 CHECK (spin_every_n_stamps >= 1),
    roulette_weights_json JSONB NOT NULL
        DEFAULT '{"XP_200":40,"MULTIPLIER_1_5":30,"RAFFLE_TICKET":20,"PHYSICAL_PRIZE":10}'::jsonb
        CHECK (jsonb_typeof(roulette_weights_json) = 'object')
);

-- RLS: SELECT e INSERT para authenticated en todas las tablas salvo stand_ratings (sección 15);
-- UPDATE solo donde el estado avanza (trivia del sello y estado de la tirada). Sin DELETE.
ALTER TABLE factions ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendee_factions ENABLE ROW LEVEL SECURITY;
ALTER TABLE stand_trivia ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_stamps ENABLE ROW LEVEL SECURITY;
ALTER TABLE stand_ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE xp_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_achievements ENABLE ROW LEVEL SECURITY;
ALTER TABLE roulette_spins ENABLE ROW LEVEL SECURITY;
ALTER TABLE gamification_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY factions_select ON factions FOR SELECT TO authenticated USING (true);
CREATE POLICY factions_insert ON factions FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY attendee_factions_select ON attendee_factions FOR SELECT TO authenticated USING (true);
CREATE POLICY attendee_factions_insert ON attendee_factions FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY stand_trivia_select ON stand_trivia FOR SELECT TO authenticated USING (true);
CREATE POLICY stand_trivia_insert ON stand_trivia FOR INSERT TO authenticated WITH CHECK (true);
-- user_stamps: policies sustituidas en la sección 20 (0017).
CREATE POLICY xp_transactions_select ON xp_transactions FOR SELECT TO authenticated USING (true);
CREATE POLICY xp_transactions_insert ON xp_transactions FOR INSERT TO authenticated WITH CHECK (true);
-- user_achievements: policies sustituidas en la sección 18 (0015).
CREATE POLICY roulette_spins_select ON roulette_spins FOR SELECT TO authenticated USING (true);
CREATE POLICY roulette_spins_insert ON roulette_spins FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY roulette_spins_update ON roulette_spins FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY gamification_config_select ON gamification_config FOR SELECT TO authenticated USING (true);
CREATE POLICY gamification_config_insert ON gamification_config FOR INSERT TO authenticated WITH CHECK (true);

-- 12. Autenticación, roles y unión a eventos (Spec 08, 0004_auth_roles.sql; Spec 09b, 0005_eventos_roles_union.sql)
-- Cada cuenta de Supabase Auth tiene su fila en `users` (users.id = auth.uid()).
CREATE TABLE evento_miembros (
    evento_id  UUID NOT NULL REFERENCES eventos(id),
    user_id    UUID NOT NULL REFERENCES users(id),
    rol        user_role NOT NULL DEFAULT 'ATTENDEE',  -- Spec 09b: rol del usuario en el evento
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at TIMESTAMPTZ,
    PRIMARY KEY (evento_id, user_id)
);

CREATE TRIGGER trg_evento_miembros_updated_at
BEFORE INSERT OR UPDATE ON evento_miembros
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE INDEX idx_evento_miembros_updated_at ON evento_miembros (updated_at);
CREATE INDEX idx_evento_miembros_user_id ON evento_miembros (user_id);
-- Un evento a la vez por usuario (Spec 09b).
CREATE UNIQUE INDEX evento_miembros_un_evento_por_usuario ON evento_miembros (user_id)
  WHERE deleted_at IS NULL;

-- Helpers de autorización (Spec 09b, 0005_eventos_roles_union.sql).
CREATE FUNCTION is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM users
    WHERE id = auth.uid() AND role = 'ADMIN' AND deleted_at IS NULL
  );
$$;

CREATE FUNCTION es_organizador(p_evento_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM eventos
    WHERE id = p_evento_id AND organizador_id = auth.uid() AND deleted_at IS NULL
  );
$$;

CREATE FUNCTION es_miembro(p_evento_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM evento_miembros
    WHERE evento_id = p_evento_id AND user_id = auth.uid() AND deleted_at IS NULL
  );
$$;

CREATE FUNCTION puede_gestionar_evento(p_evento_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM eventos e
    WHERE e.id = p_evento_id
      AND e.deleted_at IS NULL
      AND e.finalizado_at IS NULL
      AND (
        (is_admin() AND e.organizador_id = auth.uid())
        OR EXISTS (
          SELECT 1
          FROM evento_miembros m
          WHERE m.evento_id = e.id
            AND m.user_id = auth.uid()
            AND m.rol = 'STAFF'
            AND m.deleted_at IS NULL
        )
      )
  );
$$;

-- `codigo` y `codigo_staff` comparten espacio de unicidad (error 23505 si chocan).
CREATE FUNCTION comprobar_codigos_evento() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.codigo IS NULL AND NEW.codigo_staff IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('eventos_codigos'));

  IF NEW.codigo IS NOT NULL AND NEW.codigo = NEW.codigo_staff THEN
    RAISE EXCEPTION 'codigo y codigo_staff deben ser distintos'
      USING ERRCODE = '23505', CONSTRAINT = 'eventos_codigos_distintos';
  END IF;

  IF EXISTS (
    SELECT 1 FROM eventos
    WHERE id <> NEW.id
      AND (codigo = NEW.codigo_staff OR codigo_staff = NEW.codigo)
  ) THEN
    RAISE EXCEPTION 'El código ya lo usa otro evento'
      USING ERRCODE = '23505', CONSTRAINT = 'eventos_codigos_distintos';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_eventos_codigos
BEFORE INSERT OR UPDATE OF codigo, codigo_staff ON eventos
FOR EACH ROW EXECUTE FUNCTION comprobar_codigos_evento();

-- Registro: fila de `users` con rol global fijo USER.
CREATE FUNCTION handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO users (id, name, email, role)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''), split_part(NEW.email, '@', 1)),
    NEW.email,
    'USER'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION handle_new_user();

-- Solo un ADMIN cambia `role` desde la API (el panel y el SQL Editor no se ven afectados).
CREATE FUNCTION proteger_role() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role
     AND current_user IN ('authenticated', 'anon')
     AND NOT is_admin() THEN
    RAISE EXCEPTION 'Solo un ADMIN puede cambiar el rol global de un usuario'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_users_proteger_role
BEFORE UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION proteger_role();

-- RPC de pertenencia (Spec 09b). Únicas vías para escribir en evento_miembros desde un USER.
-- Resultados de la unión, en este orden: es_admin, no_existe, finalizado, ya_miembro,
-- aforo_completo, en_otro_evento, unido (aforo_completo se añade en Spec 11 / 0008).
CREATE FUNCTION unirse_a_evento(p_codigo text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_codigo text := upper(regexp_replace(coalesce(p_codigo, ''), '[[:space:]-]', '', 'g'));
  v_evento eventos%ROWTYPE;
  v_rol    user_role;
  v_actual user_role;
  v_ocupacion bigint;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Necesitas iniciar sesión para unirte a un evento' USING ERRCODE = '42501';
  END IF;

  IF is_admin() THEN
    RETURN jsonb_build_object('resultado', 'es_admin');
  END IF;

  SELECT * INTO v_evento FROM eventos
  WHERE deleted_at IS NULL AND (codigo = v_codigo OR codigo_staff = v_codigo)
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;

  IF v_evento.finalizado_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'finalizado');
  END IF;
  IF v_evento.codigo = v_codigo AND v_evento.abierto_at IS NULL THEN
    RETURN jsonb_build_object('resultado', 'en_preparacion');
  END IF;

  SELECT rol INTO v_actual FROM evento_miembros
  WHERE evento_id = v_evento.id AND user_id = v_uid AND deleted_at IS NULL;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'resultado', 'ya_miembro', 'evento_id', v_evento.id, 'titulo', v_evento.titulo, 'rol', v_actual
    );
  END IF;

  SELECT COUNT(*) INTO v_ocupacion
  FROM evento_miembros
  WHERE evento_id = v_evento.id AND deleted_at IS NULL;
  IF v_ocupacion >= v_evento.aforo_global THEN
    RETURN jsonb_build_object(
      'resultado', 'aforo_completo',
      'codigo', 'EVENTO_AFORO_COMPLETO'
    );
  END IF;

  IF EXISTS (SELECT 1 FROM evento_miembros WHERE user_id = v_uid AND deleted_at IS NULL) THEN
    RETURN jsonb_build_object('resultado', 'en_otro_evento');
  END IF;

  v_rol := CASE WHEN v_evento.codigo_staff = v_codigo THEN 'STAFF' ELSE 'ATTENDEE' END;

  BEGIN
    INSERT INTO evento_miembros (evento_id, user_id, rol)
    VALUES (v_evento.id, v_uid, v_rol)
    ON CONFLICT (evento_id, user_id) DO UPDATE SET deleted_at = NULL, rol = EXCLUDED.rol;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('resultado', 'en_otro_evento');
  END;

  RETURN jsonb_build_object(
    'resultado', 'unido', 'evento_id', v_evento.id, 'titulo', v_evento.titulo, 'rol', v_rol
  );
END;
$$;

CREATE FUNCTION abrir_evento(p_evento_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_evento eventos%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;

  SELECT * INTO v_evento
  FROM eventos
  WHERE id = p_evento_id AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;
  IF NOT (is_admin() AND v_evento.organizador_id = auth.uid()) THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;
  IF v_evento.finalizado_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'finalizado');
  END IF;
  IF v_evento.abierto_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'ya_abierto', 'abierto_at', v_evento.abierto_at);
  END IF;

  UPDATE eventos SET abierto_at = now()
  WHERE id = p_evento_id
  RETURNING * INTO v_evento;
  RETURN jsonb_build_object(
    'resultado', 'abierto',
    'evento_id', v_evento.id,
    'abierto_at', v_evento.abierto_at
  );
END;
$$;

CREATE FUNCTION abandonar_evento() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Necesitas iniciar sesión para abandonar un evento' USING ERRCODE = '42501';
  END IF;

  UPDATE evento_miembros SET deleted_at = now()
  WHERE user_id = auth.uid() AND deleted_at IS NULL;
END;
$$;

CREATE FUNCTION finalizar_evento(p_evento_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT es_organizador(p_evento_id) THEN
    RAISE EXCEPTION 'Solo el organizador puede finalizar el evento' USING ERRCODE = '42501';
  END IF;

  UPDATE eventos SET finalizado_at = COALESCE(finalizado_at, now()) WHERE id = p_evento_id;

  UPDATE evento_miembros SET deleted_at = now()
  WHERE evento_id = p_evento_id AND deleted_at IS NULL;

  -- Spec 15 (US-15.3, 0025): libera todas las pulseras del evento.
  UPDATE nfc_tags SET deleted_at = now()
  WHERE type = 'USER_WRISTBAND' AND evento_id = p_evento_id AND deleted_at IS NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION is_admin(), es_organizador(uuid), es_miembro(uuid),
  puede_gestionar_evento(uuid),
  unirse_a_evento(text), abrir_evento(uuid), abandonar_evento(), finalizar_evento(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_admin(), es_organizador(uuid), es_miembro(uuid),
  puede_gestionar_evento(uuid),
  unirse_a_evento(text), abrir_evento(uuid), abandonar_evento(), finalizar_evento(uuid)
  TO authenticated;

-- RLS de `users`: SELECT para authenticated (bucle de arriba); UPDATE de la propia fila o ADMIN;
-- sin INSERT desde el cliente (lo hace handle_new_user) y sin DELETE.
DROP POLICY users_insert ON users;
DROP POLICY users_update ON users;
CREATE POLICY users_update ON users FOR UPDATE TO authenticated
  USING (id = auth.uid() OR is_admin())
  WITH CHECK (id = auth.uid() OR is_admin());

-- RLS de `eventos` (Spec 09b): el organizador y los miembros activos. Sin DELETE.
CREATE POLICY eventos_select ON eventos FOR SELECT TO authenticated
  USING (organizador_id = auth.uid() OR es_miembro(id));
CREATE POLICY eventos_insert ON eventos FOR INSERT TO authenticated
  WITH CHECK (is_admin() AND organizador_id = auth.uid());
CREATE POLICY eventos_update ON eventos FOR UPDATE TO authenticated
  USING (organizador_id = auth.uid())
  WITH CHECK (organizador_id = auth.uid());

-- RLS de `stands` (Spec 09b): SELECT por organizador o pertenencia; INSERT y UPDATE del bucle.
DROP POLICY stands_select ON stands;
CREATE POLICY stands_select ON stands FOR SELECT TO authenticated
  USING (evento_id IS NOT NULL AND (es_organizador(evento_id) OR es_miembro(evento_id)));
DROP POLICY stands_insert ON stands;
DROP POLICY stands_update ON stands;
CREATE POLICY stands_insert ON stands FOR INSERT TO authenticated
  WITH CHECK (
    evento_id IS NOT NULL
    AND deleted_at IS NULL
    AND creado_por IS NOT DISTINCT FROM auth.uid()
    AND puede_gestionar_evento(evento_id)
  );
CREATE POLICY stands_update ON stands FOR UPDATE TO authenticated
  USING (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id))
  WITH CHECK (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id));

-- RLS de `evento_miembros` (Spec 09b): filas propias, del evento que organiza o del evento al
-- que pertenece; sin INSERT desde el cliente (solo RPC); UPDATE (cambio de rol) solo el
-- organizador; sin DELETE.
ALTER TABLE evento_miembros ENABLE ROW LEVEL SECURITY;
CREATE POLICY evento_miembros_select ON evento_miembros FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR es_organizador(evento_id) OR es_miembro(evento_id));
CREATE POLICY evento_miembros_update ON evento_miembros FOR UPDATE TO authenticated
  USING (es_organizador(evento_id))
  WITH CHECK (es_organizador(evento_id));

-- RLS del mapa, aforo y notificaciones (Spec 03; 0006_spec03_realtime_notifications_zones.sql).
DROP POLICY zones_select ON zones;
DROP POLICY IF EXISTS zones_insert ON zones;
DROP POLICY IF EXISTS zones_update ON zones;
CREATE POLICY zones_select ON zones FOR SELECT TO authenticated
  USING (evento_id IS NOT NULL AND (es_organizador(evento_id) OR es_miembro(evento_id)));
CREATE POLICY zones_insert ON zones FOR INSERT TO authenticated
  WITH CHECK (
    evento_id IS NOT NULL
    AND deleted_at IS NULL
    AND creado_por IS NOT DISTINCT FROM auth.uid()
    AND puede_gestionar_evento(evento_id)
  );
CREATE POLICY zones_update ON zones FOR UPDATE TO authenticated
  USING (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id))
  WITH CHECK (evento_id IS NOT NULL AND puede_gestionar_evento(evento_id));

DROP POLICY access_logs_select ON access_logs;
CREATE POLICY access_logs_select ON access_logs FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM zones
      WHERE zones.id = access_logs.zone_id
        AND (es_organizador(zones.evento_id) OR es_miembro(zones.evento_id))
    )
  );
REVOKE SELECT ON TABLE public.access_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, zone_id, action, "timestamp", created_at, updated_at, deleted_at)
  ON TABLE public.access_logs TO authenticated;

-- Entradas y salidas de las puertas (0022): solo las registra quien controla las puertas del
-- evento de la sala (ADMIN organizador o STAFF activo, también con el evento finalizado) y solo
-- para un miembro activo; inmutables (sin UPDATE ni DELETE). `user_id` solo se baja con la RPC
-- `accesos_de_evento`, que responde solo a quien controla las puertas.
CREATE FUNCTION controla_puertas(p_evento_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM eventos e
    WHERE e.id = p_evento_id
      AND e.deleted_at IS NULL
      AND (
        (is_admin() AND e.organizador_id = auth.uid())
        OR EXISTS (
          SELECT 1 FROM evento_miembros m
          WHERE m.evento_id = e.id AND m.user_id = auth.uid()
            AND m.rol = 'STAFF' AND m.deleted_at IS NULL
        )
      )
  )
$$;

CREATE FUNCTION acceso_registrable(p_zone_id uuid, p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM zones z
    WHERE z.id = p_zone_id
      AND z.evento_id IS NOT NULL
      AND controla_puertas(z.evento_id)
      AND EXISTS (
        SELECT 1 FROM evento_miembros m
        WHERE m.evento_id = z.evento_id AND m.user_id = p_user_id AND m.deleted_at IS NULL
      )
  )
$$;

CREATE POLICY access_logs_insert ON access_logs FOR INSERT TO authenticated
  WITH CHECK (
    user_id IS NOT NULL
    AND deleted_at IS NULL
    AND acceso_registrable(zone_id, user_id)
  );
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.access_logs FROM PUBLIC, anon, authenticated;
GRANT INSERT (id, user_id, zone_id, action, "timestamp") ON public.access_logs TO authenticated;

CREATE FUNCTION accesos_de_evento(
  p_evento_id uuid,
  p_desde_updated_at timestamptz DEFAULT NULL,
  p_desde_id uuid DEFAULT NULL,
  p_limite integer DEFAULT 500
) RETURNS TABLE (
  id uuid, user_id uuid, zone_id uuid, action text, "timestamp" text, updated_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.id, a.user_id, a.zone_id, a.action::text,
         to_char(a."timestamp", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), a.updated_at
  FROM access_logs a
  JOIN zones z ON z.id = a.zone_id
  WHERE z.evento_id = p_evento_id
    AND a.deleted_at IS NULL
    AND controla_puertas(p_evento_id)
    AND (
      p_desde_updated_at IS NULL
      OR a.updated_at > p_desde_updated_at
      OR (a.updated_at = p_desde_updated_at AND a.id > p_desde_id)
    )
  ORDER BY a.updated_at, a.id
  LIMIT LEAST(GREATEST(COALESCE(p_limite, 500), 1), 1000)
$$;
CREATE INDEX idx_access_logs_updated_id ON access_logs (updated_at, id);

CREATE TRIGGER trg_notifications_updated_at
BEFORE INSERT OR UPDATE ON notifications
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_device_push_tokens_updated_at
BEFORE INSERT OR UPDATE ON device_push_tokens
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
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
CREATE POLICY device_push_tokens_select ON device_push_tokens FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY device_push_tokens_insert ON device_push_tokens FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
CREATE POLICY device_push_tokens_update ON device_push_tokens FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY device_push_tokens_delete ON device_push_tokens FOR DELETE TO authenticated
  USING (user_id = auth.uid());

-- Storage privado de mapas de evento (Spec 11 / migration 0008).
INSERT INTO storage.buckets (
  id, name, public, file_size_limit, allowed_mime_types
)
VALUES (
  'event-maps', 'event-maps', false, 5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY event_maps_select ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'event-maps'
  AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  AND EXISTS (
    SELECT 1 FROM public.eventos AS evento
    WHERE evento.id::text = split_part(storage.objects.name, '/', 1)
      AND evento.deleted_at IS NULL
      AND (
        (evento.organizador_id = auth.uid() AND public.is_admin())
        OR public.es_miembro(evento.id)
      )
  )
);
CREATE POLICY event_maps_insert ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'event-maps'
  AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  AND EXISTS (
    SELECT 1 FROM public.eventos AS evento
    WHERE evento.id::text = split_part(storage.objects.name, '/', 1)
      AND evento.organizador_id = auth.uid()
      AND evento.deleted_at IS NULL AND evento.finalizado_at IS NULL
      AND public.is_admin()
  )
);
CREATE POLICY event_maps_update ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'event-maps'
  AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  AND EXISTS (
    SELECT 1 FROM public.eventos AS evento
    WHERE evento.id::text = split_part(storage.objects.name, '/', 1)
      AND evento.organizador_id = auth.uid()
      AND evento.deleted_at IS NULL AND evento.finalizado_at IS NULL
      AND public.is_admin()
  )
)
WITH CHECK (
  bucket_id = 'event-maps'
  AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  AND EXISTS (
    SELECT 1 FROM public.eventos AS evento
    WHERE evento.id::text = split_part(storage.objects.name, '/', 1)
      AND evento.organizador_id = auth.uid()
      AND evento.deleted_at IS NULL AND evento.finalizado_at IS NULL
      AND public.is_admin()
  )
);
CREATE POLICY event_maps_delete ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'event-maps'
  AND name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.](jpg|png|webp)$'
  AND EXISTS (
    SELECT 1 FROM public.eventos AS evento
    WHERE evento.id::text = split_part(storage.objects.name, '/', 1)
      AND evento.organizador_id = auth.uid()
      AND evento.deleted_at IS NULL AND evento.finalizado_at IS NULL
      AND public.is_admin()
  )
);

DROP POLICY eventos_update ON eventos;
CREATE POLICY eventos_update ON eventos FOR UPDATE TO authenticated
  USING (
    is_admin()
    AND organizador_id = auth.uid()
    AND deleted_at IS NULL
    AND finalizado_at IS NULL
  )
  WITH CHECK (
    is_admin()
    AND organizador_id = auth.uid()
    AND (deleted_at IS NOT NULL OR finalizado_at IS NULL)
  );

-- TASK-40 / US-12.3: el cliente no puede alterar creador o borrado lógico por REST.
CREATE FUNCTION proteger_borrado_mapa() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
      OR NEW.creado_por IS DISTINCT FROM OLD.creado_por)
     AND current_user <> pg_get_userbyid(
       (SELECT relowner FROM pg_class WHERE oid = TG_RELID)
     )
     AND current_user <> 'service_role' THEN
    RAISE EXCEPTION 'deleted_at y creado_por solo se modifican mediante las RPC de borrado'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_stands_proteger_borrado_mapa
BEFORE UPDATE ON stands
FOR EACH ROW EXECUTE FUNCTION proteger_borrado_mapa();
CREATE TRIGGER trg_zones_proteger_borrado_mapa
BEFORE UPDATE ON zones
FOR EACH ROW EXECUTE FUNCTION proteger_borrado_mapa();

REVOKE UPDATE ON TABLE stands, zones FROM PUBLIC, anon, authenticated;
GRANT UPDATE (id, name, owner_id, map_x, map_y, evento_id, zone_id, creado_por)
  ON stands TO authenticated;
GRANT UPDATE (id, name, max_capacity, current_capacity, required_role, evento_id, map_x, map_y, area_json, creado_por)
  ON zones TO authenticated;

CREATE OR REPLACE FUNCTION borrar_stand(p_stand_id UUID) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_stand stands%ROWTYPE;
  v_evento eventos%ROWTYPE;
  v_deleted_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;

  SELECT * INTO v_stand
  FROM stands
  WHERE id = p_stand_id AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;

  SELECT * INTO v_evento FROM eventos WHERE id = v_stand.evento_id FOR UPDATE;
  IF NOT FOUND OR v_evento.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;
  IF v_evento.abierto_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'evento_abierto');
  END IF;
  IF v_evento.finalizado_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'finalizado');
  END IF;

  IF NOT (
    (is_admin() AND v_evento.organizador_id = auth.uid())
    OR (
      v_stand.creado_por = auth.uid()
      AND EXISTS (
        SELECT 1 FROM evento_miembros m
        WHERE m.evento_id = v_evento.id
          AND m.user_id = auth.uid()
          AND m.rol = 'STAFF'
          AND m.deleted_at IS NULL
      )
    )
  ) THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;

  v_deleted_at := now();
  UPDATE stands SET deleted_at = v_deleted_at WHERE id = p_stand_id;
  -- Spec 16 (0021): la pegatina NFC del estand queda libre para otro estand del evento.
  UPDATE nfc_tags SET deleted_at = v_deleted_at
  WHERE type = 'STAND_POINT' AND stand_id = p_stand_id AND deleted_at IS NULL;
  IF to_regclass('public.event_achievements') IS NOT NULL THEN
    EXECUTE
      'UPDATE public.event_achievements
       SET deleted_at = $1 WHERE stand_id = $2 AND deleted_at IS NULL'
      USING v_deleted_at, p_stand_id;
  END IF;

  RETURN jsonb_build_object('resultado', 'borrado', 'deleted_at', v_deleted_at);
END;
$$;

CREATE OR REPLACE FUNCTION borrar_sala(p_zone_id UUID) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_zone zones%ROWTYPE;
  v_evento eventos%ROWTYPE;
  v_deleted_at TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;

  SELECT * INTO v_zone
  FROM zones
  WHERE id = p_zone_id AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;

  SELECT * INTO v_evento FROM eventos WHERE id = v_zone.evento_id FOR UPDATE;
  IF NOT FOUND OR v_evento.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;
  IF v_evento.abierto_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'evento_abierto');
  END IF;
  IF v_evento.finalizado_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'finalizado');
  END IF;

  IF NOT (
    (is_admin() AND v_evento.organizador_id = auth.uid())
    OR (
      v_zone.creado_por = auth.uid()
      AND EXISTS (
        SELECT 1 FROM evento_miembros m
        WHERE m.evento_id = v_evento.id
          AND m.user_id = auth.uid()
          AND m.rol = 'STAFF'
          AND m.deleted_at IS NULL
      )
    )
  ) THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;

  v_deleted_at := now();
  UPDATE zones SET deleted_at = v_deleted_at WHERE id = p_zone_id;
  UPDATE stands SET zone_id = NULL WHERE zone_id = p_zone_id AND deleted_at IS NULL;
  -- Spec 17 (0024): libera la pegatina NFC de la sala.
  UPDATE nfc_tags SET deleted_at = v_deleted_at
  WHERE type = 'ZONE_CHECKPOINT' AND zone_id = p_zone_id AND deleted_at IS NULL;
  IF to_regclass('public.event_achievements') IS NOT NULL THEN
    EXECUTE
      'UPDATE public.event_achievements
       SET deleted_at = $1 WHERE zone_id = $2 AND deleted_at IS NULL'
      USING v_deleted_at, p_zone_id;
  END IF;

  RETURN jsonb_build_object('resultado', 'borrado', 'deleted_at', v_deleted_at);
END;
$$;

REVOKE EXECUTE ON FUNCTION borrar_stand(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION borrar_sala(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION borrar_stand(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION borrar_sala(UUID) TO authenticated;

-- 15. Valoraciones (Spec 14a, 0012_valoraciones.sql)
-- Solo valora un ATTENDEE/VIP/EXHIBITOR del evento abierto, activo o dado de baja al finalizarlo.
-- Cada uno lee solo sus valoraciones; el ADMIN organizador, las event_ratings de su evento.
-- La media de cada stand se sirve con la RPC ranking_stands, sin exponer quién votó qué.
CREATE FUNCTION public.fijar_evento_stand_rating() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT s.evento_id INTO NEW.evento_id FROM public.stands s WHERE s.id = NEW.stand_id;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fijar_evento_stand_rating() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_stand_ratings_evento BEFORE INSERT ON public.stand_ratings
FOR EACH ROW EXECUTE FUNCTION public.fijar_evento_stand_rating();

-- Valoración del evento.
CREATE TABLE public.event_ratings (
  id UUID PRIMARY KEY,
  evento_id UUID NOT NULL REFERENCES public.eventos(id),
  user_id UUID NOT NULL REFERENCES public.users(id),
  stars SMALLINT NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment TEXT CHECK (comment IS NULL OR char_length(comment) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT event_ratings_evento_user_key UNIQUE (evento_id, user_id)
);
CREATE INDEX idx_event_ratings_user ON public.event_ratings(user_id);
ALTER TABLE public.event_ratings ENABLE ROW LEVEL SECURITY;

-- ¿Puede auth.uid() valorar en este evento? Miembro asistente del evento abierto, activo o
--    dado de baja por finalizar_evento (que pone deleted_at = finalizado_at = now()).
CREATE FUNCTION public.puede_valorar_evento(p_evento_id UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.evento_miembros m
    JOIN public.eventos e ON e.id = m.evento_id
    WHERE m.evento_id = p_evento_id
      AND m.user_id = auth.uid()
      AND m.rol IN ('ATTENDEE', 'VIP', 'EXHIBITOR')
      AND e.deleted_at IS NULL
      AND e.abierto_at IS NOT NULL
      AND (m.deleted_at IS NULL
           OR (e.finalizado_at IS NOT NULL AND m.deleted_at >= e.finalizado_at))
  );
$$;
REVOKE EXECUTE ON FUNCTION public.puede_valorar_evento(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.puede_valorar_evento(UUID) TO authenticated;

-- RLS. Sin UPDATE ni DELETE (inmutables).
CREATE POLICY stand_ratings_select ON public.stand_ratings FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY stand_ratings_insert ON public.stand_ratings FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.stands s
                WHERE s.id = stand_id
                  AND s.deleted_at IS NULL
                  AND public.puede_valorar_evento(s.evento_id))
  );

CREATE POLICY event_ratings_select ON public.event_ratings FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.es_organizador(evento_id));
CREATE POLICY event_ratings_insert ON public.event_ratings FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.puede_valorar_evento(evento_id));

REVOKE UPDATE, DELETE, TRUNCATE ON public.stand_ratings, public.event_ratings
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.stand_ratings, public.event_ratings TO authenticated;

-- Media de cada stand para los miembros activos y el organizador. Media bayesiana con
--    m = 5 y C = media de todas las valoraciones del evento; sin user_id ni filas individuales.
CREATE FUNCTION public.ranking_stands(p_evento_id UUID)
RETURNS TABLE (evento_id UUID, stand_id UUID, bayesian_score NUMERIC, average_stars NUMERIC,
               rating_count INTEGER, stamp_count INTEGER)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
BEGIN
  IF NOT (public.es_organizador(p_evento_id) OR public.es_miembro(p_evento_id)) THEN
    RAISE EXCEPTION 'no_autorizado' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH r AS (
    SELECT sr.stand_id AS sid, sr.stars
    FROM public.stand_ratings sr
    JOIN public.stands s ON s.id = sr.stand_id AND s.deleted_at IS NULL
    WHERE sr.evento_id = p_evento_id
  ), c AS (
    SELECT COALESCE(AVG(r.stars), 0) AS media FROM r
  )
  SELECT p_evento_id,
         s.id,
         ROUND((COUNT(r.stars) * COALESCE(AVG(r.stars), 0) + 5 * c.media) / (COUNT(r.stars) + 5), 2),
         ROUND(AVG(r.stars), 2),
         COUNT(r.stars)::INTEGER,
         (SELECT COUNT(*)::INTEGER FROM public.user_stamps us WHERE us.stand_id = s.id)
  FROM public.stands s
  CROSS JOIN c
  LEFT JOIN r ON r.sid = s.id
  WHERE s.evento_id = p_evento_id AND s.deleted_at IS NULL
  GROUP BY s.id, c.media;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ranking_stands(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ranking_stands(UUID) TO authenticated;

-- 16. Retos de los stands (Spec 13, 0013_retos_de_stands.sql)
-- Como mucho un reto activo por stand (cuestionario o minijuego). Lo editan el STAFF del evento,
-- el ADMIN organizador y el EXHIBITOR dueño del stand. Los intentos son append-only.
-- El reto se corrige en el móvil: el servidor no valida respuestas ni puntuaciones.

-- 1. Reto de un stand.
CREATE TABLE public.stand_retos (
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
-- Un reto activo por estand y tipo (Spec 17, 0023).
CREATE UNIQUE INDEX stand_retos_stand_tipo_key
  ON public.stand_retos (stand_id, tipo) WHERE deleted_at IS NULL;
CREATE INDEX idx_stand_retos_evento ON public.stand_retos (evento_id);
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
CREATE TABLE public.reto_intentos (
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
CREATE INDEX idx_reto_intentos_user_stand ON public.reto_intentos (user_id, stand_id);
CREATE INDEX idx_reto_intentos_evento ON public.reto_intentos (evento_id);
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

-- 17. Logros configurables de stands y salas (Spec 12, 0014_logros_stands_salas.sql)
-- Cero o más logros por stand o por sala (nunca de los dos). Los editan el STAFF del evento y el
-- ADMIN organizador (puede_gestionar_evento). Quitar uno = deleted_at; borrar_stand y borrar_sala
-- quitan los suyos. No dan XP.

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

-- 2. Logros conseguidos (user_achievements): un logro configurable por persona.
ALTER TABLE public.user_achievements
  ADD CONSTRAINT user_achievements_achievement_id_fkey
  FOREIGN KEY (achievement_id) REFERENCES public.event_achievements(id);
CREATE UNIQUE INDEX user_achievements_user_achievement_key
  ON public.user_achievements (user_id, achievement_id) WHERE achievement_id IS NOT NULL;

-- 18. Logros conseguidos de stands y salas (Spec 12, 0015_logros_conseguidos.sql)
-- evento_id del logro conseguido por trigger. Insignia fija: solo la propia persona. Logro
-- configurable: la propia persona si es miembro, o quien gestiona el evento (logro de sala, al
-- registrar la entrada en la puerta) para un miembro. Leen la persona y quien gestiona el evento.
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

-- 19. Premios de salida (Spec 12, 0016_premios.sql)
-- Tramos por evento (los gestiona puede_gestionar_evento, los leen los miembros) y una entrega por
-- persona y evento, que solo escribe entregar_premio tras recalcular el porcentaje en el servidor.

-- 1. Tramos de premio.
CREATE TABLE IF NOT EXISTS public.prize_tiers (
  id                UUID PRIMARY KEY,
  evento_id         UUID NOT NULL REFERENCES public.eventos(id) ON DELETE CASCADE,
  porcentaje_minimo SMALLINT NOT NULL CHECK (porcentaje_minimo BETWEEN 0 AND 100),
  premio            VARCHAR(100) NOT NULL CHECK (length(trim(premio)) > 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at        TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS prize_tiers_evento_porcentaje_key
  ON public.prize_tiers (evento_id, porcentaje_minimo) WHERE deleted_at IS NULL;
ALTER TABLE public.prize_tiers ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS trg_prize_tiers_updated_at ON public.prize_tiers;
CREATE TRIGGER trg_prize_tiers_updated_at BEFORE UPDATE ON public.prize_tiers
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Un tramo no cambia de evento ni de fecha de creación.
CREATE OR REPLACE FUNCTION public.fijar_campos_prize_tier() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.evento_id := OLD.evento_id;
  NEW.created_at := OLD.created_at;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fijar_campos_prize_tier() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prize_tiers_campos ON public.prize_tiers;
CREATE TRIGGER trg_prize_tiers_campos BEFORE UPDATE ON public.prize_tiers
FOR EACH ROW EXECUTE FUNCTION public.fijar_campos_prize_tier();

DROP POLICY IF EXISTS prize_tiers_select ON public.prize_tiers;
DROP POLICY IF EXISTS prize_tiers_insert ON public.prize_tiers;
DROP POLICY IF EXISTS prize_tiers_update ON public.prize_tiers;
CREATE POLICY prize_tiers_select ON public.prize_tiers FOR SELECT TO authenticated
  USING (public.es_organizador(evento_id) OR public.es_miembro(evento_id));
CREATE POLICY prize_tiers_insert ON public.prize_tiers FOR INSERT TO authenticated
  WITH CHECK (public.puede_gestionar_evento(evento_id));
CREATE POLICY prize_tiers_update ON public.prize_tiers FOR UPDATE TO authenticated
  USING (public.puede_gestionar_evento(evento_id))
  WITH CHECK (public.puede_gestionar_evento(evento_id));

REVOKE DELETE, TRUNCATE ON public.prize_tiers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.prize_tiers TO authenticated;

-- 2. Entregas: una por persona y evento.
CREATE TABLE IF NOT EXISTS public.prize_deliveries (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  evento_id      UUID NOT NULL REFERENCES public.eventos(id),
  user_id        UUID NOT NULL REFERENCES public.users(id),
  prize_tier_id  UUID NOT NULL REFERENCES public.prize_tiers(id),
  premio         VARCHAR(100) NOT NULL,   -- copia del texto en el momento de la entrega
  porcentaje     SMALLINT NOT NULL CHECK (porcentaje BETWEEN 0 AND 100),
  entregado_por  UUID NOT NULL REFERENCES public.users(id),
  entregado_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT prize_deliveries_evento_user_key UNIQUE (evento_id, user_id)
);
ALTER TABLE public.prize_deliveries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS prize_deliveries_select ON public.prize_deliveries;
CREATE POLICY prize_deliveries_select ON public.prize_deliveries FOR SELECT TO authenticated
  USING (public.puede_gestionar_evento(evento_id) OR user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.prize_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.prize_deliveries TO authenticated;

-- 3. Progreso de una persona en el evento: stands activos sellados sobre stands activos, con
--    floor (el 100 % solo con todos sellados), y el tramo más alto alcanzado. Sin stands no hay
--    tramo. Uso interno de las RPC: no se concede a los clientes.
CREATE OR REPLACE FUNCTION public.progreso_premio(p_evento_id uuid, p_user_id uuid)
RETURNS TABLE (sellados integer, total integer, porcentaje integer, tramo_id uuid, premio text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH conteo AS (
    SELECT
      (SELECT count(*)::integer FROM public.stands s
       WHERE s.evento_id = p_evento_id AND s.deleted_at IS NULL) AS total,
      (SELECT count(DISTINCT us.stand_id)::integer
       FROM public.user_stamps us
       JOIN public.stands s ON s.id = us.stand_id
       WHERE us.user_id = p_user_id AND s.evento_id = p_evento_id AND s.deleted_at IS NULL) AS sellados
  ), progreso AS (
    SELECT sellados, total,
           CASE WHEN total = 0 THEN 0 ELSE (sellados * 100) / total END AS porcentaje
    FROM conteo
  )
  SELECT p.sellados, p.total, p.porcentaje, t.id, t.premio::text
  FROM progreso p
  LEFT JOIN LATERAL (
    SELECT pt.id, pt.premio
    FROM public.prize_tiers pt
    WHERE pt.evento_id = p_evento_id AND pt.deleted_at IS NULL
      AND p.total > 0 AND pt.porcentaje_minimo <= p.porcentaje
    ORDER BY pt.porcentaje_minimo DESC
    LIMIT 1
  ) t ON true;
$$;
REVOKE EXECUTE ON FUNCTION public.progreso_premio(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Miembro activo del evento (SECURITY DEFINER: lee evento_miembros de otra persona).
CREATE OR REPLACE FUNCTION public.es_miembro_activo(p_evento_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.evento_miembros m
    WHERE m.evento_id = p_evento_id AND m.user_id = p_user_id AND m.deleted_at IS NULL
  );
$$;
REVOKE EXECUTE ON FUNCTION public.es_miembro_activo(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 4. Consulta sin entregar: lo que ve el STAFF al escanear la pulsera.
CREATE OR REPLACE FUNCTION public.consultar_premio(p_evento_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_progreso record;
  v_entrega public.prize_deliveries%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.puede_gestionar_evento(p_evento_id) THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;
  IF NOT public.es_miembro_activo(p_evento_id, p_user_id) THEN
    RETURN jsonb_build_object('resultado', 'no_es_miembro');
  END IF;

  SELECT * INTO v_progreso FROM public.progreso_premio(p_evento_id, p_user_id);
  SELECT * INTO v_entrega FROM public.prize_deliveries
  WHERE evento_id = p_evento_id AND user_id = p_user_id;

  RETURN jsonb_build_object(
    'resultado', 'consulta',
    'sellados', v_progreso.sellados,
    'total', v_progreso.total,
    'porcentaje', v_progreso.porcentaje,
    'premio', v_progreso.premio,
    'entrega', CASE WHEN v_entrega.id IS NULL THEN NULL ELSE jsonb_build_object(
      'premio', v_entrega.premio,
      'porcentaje', v_entrega.porcentaje,
      'entregado_at', v_entrega.entregado_at
    ) END
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION public.consultar_premio(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consultar_premio(uuid, uuid) TO authenticated;

-- 5. Entrega: una sola por persona y evento, aunque dos móviles la pidan a la vez
--    (ON CONFLICT sobre prize_deliveries_evento_user_key).
CREATE OR REPLACE FUNCTION public.entregar_premio(p_evento_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_progreso record;
  v_entrega public.prize_deliveries%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.puede_gestionar_evento(p_evento_id) THEN
    RETURN jsonb_build_object('resultado', 'no_autorizado');
  END IF;
  IF NOT public.es_miembro_activo(p_evento_id, p_user_id) THEN
    RETURN jsonb_build_object('resultado', 'no_es_miembro');
  END IF;

  SELECT * INTO v_progreso FROM public.progreso_premio(p_evento_id, p_user_id);

  IF v_progreso.tramo_id IS NOT NULL THEN
    INSERT INTO public.prize_deliveries
      (evento_id, user_id, prize_tier_id, premio, porcentaje, entregado_por)
    VALUES
      (p_evento_id, p_user_id, v_progreso.tramo_id, v_progreso.premio, v_progreso.porcentaje, auth.uid())
    ON CONFLICT (evento_id, user_id) DO NOTHING
    RETURNING * INTO v_entrega;
    IF v_entrega.id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'resultado', 'entregado',
        'premio', v_entrega.premio,
        'porcentaje', v_entrega.porcentaje
      );
    END IF;
  END IF;

  -- Ya entregado (también si ahora no le correspondería nada: se entregó antes).
  SELECT * INTO v_entrega FROM public.prize_deliveries
  WHERE evento_id = p_evento_id AND user_id = p_user_id;
  IF v_entrega.id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'resultado', 'ya_entregado',
      'premio', v_entrega.premio,
      'porcentaje', v_entrega.porcentaje,
      'entregado_at', v_entrega.entregado_at
    );
  END IF;

  RETURN jsonb_build_object('resultado', 'sin_premio', 'porcentaje', v_progreso.porcentaje);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.entregar_premio(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.entregar_premio(uuid, uuid) TO authenticated;

-- 20. Sellos en el servidor (Spec 12, 0017_sellos_rls.sql)
-- Los sube el móvil del asistente (consultar_premio/entregar_premio cuentan user_stamps).
-- evento_id por trigger desde el estand. INSERT: la propia persona, si es miembro del evento.
-- Leen la persona y quien gestiona el evento. Sin UPDATE ni DELETE.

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

-- 21. Pulseras personales y contactos B2B (Spec 15, 0018_pulseras_y_leads.sql)
-- nfc_tags: evento_id (trigger), un UID activo por evento y una pulsera activa por miembro; cada uno
-- vincula solo su pulsera siendo miembro activo; los miembros y el organizador leen las del evento.
-- leads: evento_id y tag_uid; un contacto por evento; solo los inserta y lee quien escanea.

-- ── 1. nfc_tags: evento ─────────────────────────────────────────────────

-- UID en hexadecimal, en mayúsculas y sin separadores (el seed los guarda con ':').
CREATE OR REPLACE FUNCTION public.normalizar_uid(p_uid text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT upper(regexp_replace(coalesce(p_uid, ''), '[^0-9A-Fa-f]', '', 'g'))
$$;

ALTER TABLE public.nfc_tags
  ADD COLUMN IF NOT EXISTS evento_id uuid REFERENCES public.eventos(id) ON DELETE CASCADE;

UPDATE public.nfc_tags t SET evento_id = s.evento_id
  FROM public.stands s
  WHERE t.type = 'STAND_POINT' AND t.stand_id = s.id AND t.evento_id IS NULL;
UPDATE public.nfc_tags t SET evento_id = z.evento_id
  FROM public.zones z
  WHERE t.type = 'ZONE_CHECKPOINT' AND t.zone_id = z.id AND t.evento_id IS NULL;
UPDATE public.nfc_tags t SET evento_id = m.evento_id
  FROM public.evento_miembros m
  WHERE t.type = 'USER_WRISTBAND' AND t.user_id = m.user_id AND m.deleted_at IS NULL
    AND t.evento_id IS NULL;

-- Las etiquetas activas sin evento o con un destino incoherente quedan borradas.
UPDATE public.nfc_tags SET deleted_at = now()
WHERE deleted_at IS NULL AND (
  evento_id IS NULL
  OR NOT (
    (type = 'USER_WRISTBAND'  AND user_id  IS NOT NULL AND stand_id IS NULL AND zone_id IS NULL) OR
    (type = 'STAND_POINT'     AND stand_id IS NOT NULL AND user_id  IS NULL AND zone_id IS NULL) OR
    (type = 'ZONE_CHECKPOINT' AND zone_id  IS NOT NULL AND user_id  IS NULL AND stand_id IS NULL)
  )
);

-- Si dos etiquetas activas comparten UID en un evento (o un miembro tiene dos pulseras), se
-- conserva la más antigua.
UPDATE public.nfc_tags t SET deleted_at = now()
WHERE t.deleted_at IS NULL AND EXISTS (
  SELECT 1 FROM public.nfc_tags o
  WHERE o.deleted_at IS NULL AND o.id <> t.id AND o.evento_id = t.evento_id
    AND (o.created_at, o.id) < (t.created_at, t.id)
    AND (
      public.normalizar_uid(o.uid) = public.normalizar_uid(t.uid)
      OR (o.type = 'USER_WRISTBAND' AND t.type = 'USER_WRISTBAND' AND o.user_id = t.user_id)
    )
);

ALTER TABLE public.nfc_tags DROP CONSTRAINT IF EXISTS nfc_tags_uid_key;
ALTER TABLE public.nfc_tags DROP CONSTRAINT IF EXISTS nfc_tags_activa_completa;
ALTER TABLE public.nfc_tags ADD CONSTRAINT nfc_tags_activa_completa CHECK (
  deleted_at IS NOT NULL OR (
    evento_id IS NOT NULL AND (
      (type = 'USER_WRISTBAND'  AND user_id  IS NOT NULL AND stand_id IS NULL AND zone_id IS NULL) OR
      (type = 'STAND_POINT'     AND stand_id IS NOT NULL AND user_id  IS NULL AND zone_id IS NULL) OR
      (type = 'ZONE_CHECKPOINT' AND zone_id  IS NOT NULL AND user_id  IS NULL AND stand_id IS NULL)
    )
  )
);

-- Un UID físico, una sola etiqueta activa por evento.
CREATE UNIQUE INDEX IF NOT EXISTS nfc_tags_uid_por_evento
  ON public.nfc_tags (evento_id, public.normalizar_uid(uid)) WHERE deleted_at IS NULL;
-- Un miembro, una sola pulsera activa por evento.
CREATE UNIQUE INDEX IF NOT EXISTS nfc_tags_pulsera_por_miembro
  ON public.nfc_tags (evento_id, user_id)
  WHERE type = 'USER_WRISTBAND' AND deleted_at IS NULL;
-- Un estand, una sola pegatina activa (Spec 16, 0021).
CREATE UNIQUE INDEX IF NOT EXISTS nfc_tags_punto_por_stand
  ON public.nfc_tags (stand_id)
  WHERE type = 'STAND_POINT' AND deleted_at IS NULL;
-- Una sala, una sola pegatina activa (Spec 17, 0024). Las salas VIP no tienen pegatina.
CREATE UNIQUE INDEX IF NOT EXISTS nfc_tags_punto_por_zona
  ON public.nfc_tags (zone_id)
  WHERE type = 'ZONE_CHECKPOINT' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_nfc_tags_evento_id ON public.nfc_tags (evento_id);

-- ── 2. nfc_tags: triggers ───────────────────────────────────────────────

-- El evento de un punto fijo es el de su estand o su sala. El de una pulsera sin evento, el de
-- la membresía activa de su dueño (un usuario está en un solo evento a la vez).
CREATE OR REPLACE FUNCTION public.fijar_evento_nfc_tag() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.type = 'STAND_POINT' THEN
    SELECT s.evento_id INTO NEW.evento_id FROM public.stands s WHERE s.id = NEW.stand_id;
  ELSIF NEW.type = 'ZONE_CHECKPOINT' THEN
    SELECT z.evento_id INTO NEW.evento_id FROM public.zones z WHERE z.id = NEW.zone_id;
  ELSIF NEW.evento_id IS NULL THEN
    SELECT m.evento_id INTO NEW.evento_id FROM public.evento_miembros m
    WHERE m.user_id = NEW.user_id AND m.deleted_at IS NULL
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.fijar_evento_nfc_tag() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_nfc_tags_evento ON public.nfc_tags;
CREATE TRIGGER trg_nfc_tags_evento
BEFORE INSERT OR UPDATE OF type, stand_id, zone_id, evento_id ON public.nfc_tags
FOR EACH ROW EXECUTE FUNCTION public.fijar_evento_nfc_tag();

-- Desde la API, una pulsera no se reasigna ni se reactiva: solo se libera (deleted_at). Para
-- cambiar de pulsera se libera la anterior y se vincula otra. No afecta a las RPC
-- SECURITY DEFINER ni al SQL Editor (current_user distinto de authenticated/anon).
CREATE OR REPLACE FUNCTION public.proteger_pulsera() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') OR OLD.type <> 'USER_WRISTBAND' THEN
    RETURN NEW;
  END IF;
  IF NEW.uid IS DISTINCT FROM OLD.uid
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.evento_id IS DISTINCT FROM OLD.evento_id
     OR NEW.stand_id IS DISTINCT FROM OLD.stand_id
     OR NEW.zone_id IS DISTINCT FROM OLD.zone_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Una pulsera vinculada no se modifica: libérala y vincula otra'
      USING ERRCODE = '42501';
  END IF;
  IF OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'Una pulsera liberada no se reactiva: vincúlala de nuevo'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nfc_tags_proteger_pulsera ON public.nfc_tags;
CREATE TRIGGER trg_nfc_tags_proteger_pulsera
BEFORE UPDATE ON public.nfc_tags
FOR EACH ROW EXECUTE FUNCTION public.proteger_pulsera();

-- ── 3. nfc_tags: RLS ────────────────────────────────────────────────────
-- Sustituye las políticas genéricas USING (true) de la 0003.

DROP POLICY IF EXISTS nfc_tags_select ON public.nfc_tags;
DROP POLICY IF EXISTS nfc_tags_insert ON public.nfc_tags;
DROP POLICY IF EXISTS nfc_tags_update ON public.nfc_tags;

-- Los miembros y el organizador leen las etiquetas de su evento; cada uno, sus pulseras.
CREATE POLICY nfc_tags_select ON public.nfc_tags FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR (evento_id IS NOT NULL AND (public.es_miembro(evento_id) OR public.es_organizador(evento_id)))
  );

-- Pulsera: solo la propia y en un evento del que se es miembro activo.
-- Punto fijo: solo quien gestiona el evento (STAFF o ADMIN organizador).
CREATE POLICY nfc_tags_insert ON public.nfc_tags FOR INSERT TO authenticated
  WITH CHECK (
    (type = 'USER_WRISTBAND' AND user_id = auth.uid() AND public.es_miembro(evento_id))
    OR (type <> 'USER_WRISTBAND' AND public.puede_gestionar_evento(evento_id))
  );

-- La propia pulsera (solo para liberarla, ver proteger_pulsera) o los puntos fijos del evento.
CREATE POLICY nfc_tags_update ON public.nfc_tags FOR UPDATE TO authenticated
  USING (
    (type = 'USER_WRISTBAND' AND user_id = auth.uid())
    OR (type <> 'USER_WRISTBAND' AND public.puede_gestionar_evento(evento_id))
  )
  WITH CHECK (
    (type = 'USER_WRISTBAND' AND user_id = auth.uid())
    OR (type <> 'USER_WRISTBAND' AND public.puede_gestionar_evento(evento_id))
  );

REVOKE DELETE, TRUNCATE ON public.nfc_tags FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.nfc_tags TO authenticated;

-- ── 4. leads: evento y pulsera leída ────────────────────────────────────

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS evento_id uuid REFERENCES public.eventos(id) ON DELETE CASCADE;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS tag_uid varchar(50);

-- La hora de lectura la pone el móvil sin conexión: con zona horaria, para compararla con la
-- liberación de la pulsera. Los valores antiguos se interpretan en UTC.
ALTER TABLE public.leads
  ALTER COLUMN scanned_at TYPE timestamptz USING scanned_at AT TIME ZONE 'UTC';
UPDATE public.leads SET scanned_at = created_at WHERE scanned_at IS NULL;
ALTER TABLE public.leads
  ALTER COLUMN scanned_at SET DEFAULT now(),
  ALTER COLUMN scanned_at SET NOT NULL;

-- Los leads anteriores no tienen evento ni pulsera: quedan borrados.
UPDATE public.leads SET deleted_at = now()
WHERE deleted_at IS NULL AND (evento_id IS NULL OR tag_uid IS NULL);

ALTER TABLE public.leads DROP CONSTRAINT IF EXISTS leads_activo_completo;
ALTER TABLE public.leads ADD CONSTRAINT leads_activo_completo CHECK (
  deleted_at IS NOT NULL OR (
    evento_id IS NOT NULL AND tag_uid IS NOT NULL
    AND scanner_user_id IS NOT NULL AND scanned_user_id IS NOT NULL
    AND scanner_user_id <> scanned_user_id
  )
);

-- El mismo contacto, una sola vez por evento.
CREATE UNIQUE INDEX IF NOT EXISTS leads_un_contacto_por_evento
  ON public.leads (evento_id, scanner_user_id, scanned_user_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_leads_evento_scanner ON public.leads (evento_id, scanner_user_id);

-- ── 5. leads: RLS ───────────────────────────────────────────────────────

-- El escaneado es miembro activo del evento y la pulsera leída (tag_uid) era la suya cuando se
-- leyó, aunque después la liberara. Solo responde a quien es miembro activo de ese evento, así
-- que no revela nada que no pueda leer ya en evento_miembros y nfc_tags.
CREATE OR REPLACE FUNCTION public.lead_valido(
  p_evento_id uuid, p_scanned_user_id uuid, p_tag_uid text, p_scanned_at timestamptz
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.es_miembro(p_evento_id)
    AND EXISTS (
      SELECT 1 FROM public.evento_miembros m
      WHERE m.evento_id = p_evento_id AND m.user_id = p_scanned_user_id AND m.deleted_at IS NULL
    )
    AND EXISTS (
      SELECT 1 FROM public.nfc_tags t
      WHERE t.type = 'USER_WRISTBAND' AND t.evento_id = p_evento_id
        AND t.user_id = p_scanned_user_id
        AND public.normalizar_uid(t.uid) = public.normalizar_uid(p_tag_uid)
        AND (t.deleted_at IS NULL OR t.deleted_at > p_scanned_at)
    )
$$;
REVOKE EXECUTE ON FUNCTION public.lead_valido(uuid, uuid, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lead_valido(uuid, uuid, text, timestamptz) TO authenticated;

DROP POLICY IF EXISTS leads_select ON public.leads;
DROP POLICY IF EXISTS leads_insert ON public.leads;
DROP POLICY IF EXISTS leads_update ON public.leads;

-- Cada uno lee solo los contactos que ha capturado.
CREATE POLICY leads_select ON public.leads FOR SELECT TO authenticated
  USING (scanner_user_id = auth.uid());

-- Solo como quien escanea, siendo miembro activo, con un escaneado miembro y su pulsera.
CREATE POLICY leads_insert ON public.leads FOR INSERT TO authenticated
  WITH CHECK (
    scanner_user_id = auth.uid()
    AND public.es_miembro(evento_id)
    AND public.lead_valido(evento_id, scanned_user_id, tag_uid, scanned_at)
  );

REVOKE UPDATE, DELETE, TRUNCATE ON public.leads FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.leads TO authenticated;

-- 22. Datos de contacto de los leads (Spec 15, US-15.5, 0019_contactos_de_mis_leads.sql)
-- contactos_de_mis_leads: a quien escaneó, el nombre de cada contacto siempre; la empresa y el
-- LinkedIn, solo si la persona escaneada tiene compartir_contacto.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS compartir_contacto boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.contactos_de_mis_leads(p_evento_id uuid)
RETURNS TABLE (scanned_user_id uuid, name text, company text, linkedin_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id,
         u.name::text,
         CASE WHEN u.compartir_contacto THEN u.company::text END,
         CASE WHEN u.compartir_contacto THEN u.linkedin_url::text END
  FROM public.users u
  WHERE u.deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.evento_id = p_evento_id
        AND l.scanner_user_id = auth.uid()
        AND l.scanned_user_id = u.id
        AND l.deleted_at IS NULL
    )
$$;

REVOKE EXECUTE ON FUNCTION public.contactos_de_mis_leads(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contactos_de_mis_leads(uuid) TO authenticated;

-- 23. Perfil con apellidos y teléfono (0020_perfil_apellidos_telefono.sql)
-- El teléfono no se lee desde la API (SELECT de users por columnas): solo por mi_perfil() y,
-- si la persona lo comparte, por contactos_de_mis_leads a quien la escaneó.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS apellidos varchar(100),
  ADD COLUMN IF NOT EXISTS telefono varchar(16);

-- Teléfono normalizado por la app: «+» opcional y de 9 a 15 cifras (E.164).
ALTER TABLE public.users
  ADD CONSTRAINT users_telefono_formato CHECK (telefono IS NULL OR telefono ~ '^\+?[0-9]{9,15}$');

-- El teléfono no se lee desde la API. Desde la 0025 (sección 24) tampoco la empresa ni el LinkedIn.
REVOKE SELECT ON public.users FROM authenticated, anon;
GRANT SELECT (id, name, apellidos, email, role, compartir_contacto,
              created_at, updated_at, deleted_at)
  ON public.users TO authenticated;

-- Alta: nombre, apellidos y teléfono llegan en los metadatos del registro. Un teléfono que no
-- cumple el formato se ignora para no impedir el alta (la app ya lo valida).
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_telefono text := NULLIF(trim(NEW.raw_user_meta_data->>'telefono'), '');
BEGIN
  INSERT INTO users (id, name, apellidos, telefono, email, role)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''), split_part(NEW.email, '@', 1)),
    left(NULLIF(trim(NEW.raw_user_meta_data->>'apellidos'), ''), 100),
    CASE WHEN v_telefono ~ '^\+?[0-9]{9,15}$' THEN v_telefono END,
    NEW.email,
    'USER'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- Perfil propio, con el teléfono.
CREATE OR REPLACE FUNCTION public.mi_perfil()
RETURNS TABLE (name text, apellidos text, email text, telefono text, compartir_contacto boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.name::text, u.apellidos::text, u.email::text, u.telefono::text, u.compartir_contacto
  FROM public.users u
  WHERE u.id = auth.uid()
$$;

-- Cambia el tipo de resultado: hay que borrarla antes.
DROP FUNCTION IF EXISTS public.contactos_de_mis_leads(uuid);
CREATE FUNCTION public.contactos_de_mis_leads(p_evento_id uuid)
RETURNS TABLE (
  scanned_user_id uuid, name text, apellidos text, company text, linkedin_url text,
  email text, telefono text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT u.id,
         u.name::text,
         u.apellidos::text,
         CASE WHEN u.compartir_contacto THEN u.company::text END,
         CASE WHEN u.compartir_contacto THEN u.linkedin_url::text END,
         CASE WHEN u.compartir_contacto THEN u.email::text END,
         CASE WHEN u.compartir_contacto THEN u.telefono::text END
  FROM public.users u
  WHERE u.deleted_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.evento_id = p_evento_id
        AND l.scanner_user_id = auth.uid()
        AND l.scanned_user_id = u.id
        AND l.deleted_at IS NULL
    )
$$;

REVOKE EXECUTE ON FUNCTION public.mi_perfil(), public.contactos_de_mis_leads(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mi_perfil(), public.contactos_de_mis_leads(uuid) TO authenticated;

-- 24. Pulseras al finalizar, privacidad de users y miembros para las puertas
--     (Spec 15, TASK-66, 0025_pulseras_al_finalizar_y_miembros.sql)
-- finalizar_evento libera las pulseras del evento (sección de eventos, arriba). La empresa y el
-- LinkedIn no se leen desde la API (GRANT de la sección 23) y las filas de users solo las ve
-- quien comparte evento. El STAFF y el ADMIN organizador bajan los miembros con su rol.

-- Miembro (activo o no) de un evento que organizas o del que eres miembro activo, o el
-- organizador de tu evento. Los antiguos miembros siguen visibles: pueden ser dueños de estands.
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

-- Miembros activos de los eventos que gestiona quien llama (puede_gestionar_evento), con su rol.
-- Un evento gestionado sin miembros sale una vez con user_id NULL.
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
