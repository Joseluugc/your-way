-- Spec 09 (US-09.1 a US-09.4): unión a eventos por código y QR, roles por evento.
--
-- Requiere 0001 a 0004 aplicadas. Idempotente: se puede ejecutar varias veces.
--
-- Cambia el modelo de roles de la Spec 08:
--   - users.role (global) pasa a ser ADMIN o USER (tipo rol_global). Solo un ADMIN crea eventos.
--   - evento_miembros.rol (por evento) es STAFF, ATTENDEE, VIP o EXHIBITOR (tipo user_role,
--     que se mantiene también para zones.required_role).
-- Después de aplicarla, ejecutar seed.sql y (solo en desarrollo) seed_auth.sql.

BEGIN;

-- 1. Rol global.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'rol_global') THEN
    CREATE TYPE rol_global AS ENUM ('ADMIN', 'USER');
  END IF;
END;
$$;

-- 2. Columnas nuevas de eventos. finalizado_at NULL = evento activo.
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS codigo_staff VARCHAR(12) UNIQUE;
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS organizador_id UUID REFERENCES users(id);
ALTER TABLE eventos ADD COLUMN IF NOT EXISTS finalizado_at TIMESTAMPTZ;

-- Un ADMIN tiene como máximo un evento activo.
CREATE UNIQUE INDEX IF NOT EXISTS eventos_un_activo_por_admin ON eventos (organizador_id)
  WHERE finalizado_at IS NULL AND deleted_at IS NULL;

-- 3. Rol por evento y un evento a la vez por usuario.
ALTER TABLE evento_miembros ADD COLUMN IF NOT EXISTS rol user_role NOT NULL DEFAULT 'ATTENDEE';
CREATE UNIQUE INDEX IF NOT EXISTS evento_miembros_un_evento_por_usuario ON evento_miembros (user_id)
  WHERE deleted_at IS NULL;

-- 4. Migración de los datos actuales (solo la primera vez: users.role aún es user_role).
--    Cada miembro recibe como rol del evento el rol global que tenía; después STAFF → ADMIN
--    y el resto → USER. Los ADMIN no son miembros: su fila queda con deleted_at.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'role'
      AND udt_name = 'user_role'
  ) THEN
    UPDATE evento_miembros m SET rol = u.role FROM users u WHERE u.id = m.user_id;

    ALTER TABLE users ALTER COLUMN role DROP DEFAULT;
    ALTER TABLE users ALTER COLUMN role TYPE rol_global
      USING (CASE WHEN role = 'STAFF' THEN 'ADMIN' ELSE 'USER' END)::rol_global;
    ALTER TABLE users ALTER COLUMN role SET DEFAULT 'USER';

    UPDATE evento_miembros SET deleted_at = now()
    WHERE deleted_at IS NULL
      AND user_id IN (SELECT id FROM users WHERE role = 'ADMIN');
  END IF;
END;
$$;

-- El evento demo pasa a ser de Elena (ADMIN) y recibe su código de staff.
UPDATE eventos
SET organizador_id = 'd1000000-0000-4000-8000-000000000008',
    codigo_staff = COALESCE(codigo_staff, 'YWSTAF')
WHERE id = '00000000-0000-4000-8000-000000000001'
  AND organizador_id IS NULL
  AND EXISTS (SELECT 1 FROM users WHERE id = 'd1000000-0000-4000-8000-000000000008');

-- 5. `codigo` y `codigo_staff` comparten espacio de unicidad: un texto no puede ser a la vez
--    código de asistentes de un evento y de staff de otro (ni los dos de un mismo evento).
--    El UNIQUE de cada columna no lo cubre; lo impone este trigger con el mismo error 23505.
--    El bloqueo serializa las escrituras de códigos para que la comprobación no tenga carreras.
CREATE OR REPLACE FUNCTION comprobar_codigos_evento() RETURNS trigger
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

DROP TRIGGER IF EXISTS trg_eventos_codigos ON eventos;
CREATE TRIGGER trg_eventos_codigos
BEFORE INSERT OR UPDATE OF codigo, codigo_staff ON eventos
FOR EACH ROW EXECUTE FUNCTION comprobar_codigos_evento();

-- 6. Helpers de autorización. SECURITY DEFINER para leer sin depender de la RLS
--    (y sin recursión entre las policies de eventos y evento_miembros).
CREATE OR REPLACE FUNCTION is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM users
    WHERE id = auth.uid() AND role = 'ADMIN' AND deleted_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION es_organizador(p_evento_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM eventos
    WHERE id = p_evento_id AND organizador_id = auth.uid() AND deleted_at IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION es_miembro(p_evento_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM evento_miembros
    WHERE evento_id = p_evento_id AND user_id = auth.uid() AND deleted_at IS NULL
  );
$$;

-- 7. Registro: fila de `users` siempre como USER.
CREATE OR REPLACE FUNCTION handle_new_user() RETURNS trigger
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

-- 8. Solo un ADMIN cambia `role` desde la API (el panel y el SQL Editor no se ven afectados).
CREATE OR REPLACE FUNCTION proteger_role() RETURNS trigger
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

-- 9. RPC de pertenencia. La RLS no deja a un USER escribir en evento_miembros: solo estas
--    funciones (SECURITY DEFINER) lo hacen, siempre para auth.uid().

-- Unirse con un código. Devuelve {resultado, evento_id?, titulo?, rol?}; los resultados se
-- comprueban en este orden: es_admin, no_existe, finalizado, ya_miembro, en_otro_evento, unido.
CREATE OR REPLACE FUNCTION unirse_a_evento(p_codigo text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_codigo text := upper(regexp_replace(coalesce(p_codigo, ''), '[[:space:]-]', '', 'g'));
  v_evento eventos%ROWTYPE;
  v_rol    user_role;
  v_actual user_role;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Necesitas iniciar sesión para unirte a un evento' USING ERRCODE = '42501';
  END IF;

  IF is_admin() THEN
    RETURN jsonb_build_object('resultado', 'es_admin');
  END IF;

  SELECT * INTO v_evento FROM eventos
  WHERE deleted_at IS NULL AND (codigo = v_codigo OR codigo_staff = v_codigo)
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resultado', 'no_existe');
  END IF;

  IF v_evento.finalizado_at IS NOT NULL THEN
    RETURN jsonb_build_object('resultado', 'finalizado');
  END IF;

  SELECT rol INTO v_actual FROM evento_miembros
  WHERE evento_id = v_evento.id AND user_id = v_uid AND deleted_at IS NULL;
  IF FOUND THEN
    -- El rol no cambia: para entrar con otro QR hay que abandonar el evento.
    RETURN jsonb_build_object(
      'resultado', 'ya_miembro', 'evento_id', v_evento.id, 'titulo', v_evento.titulo, 'rol', v_actual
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
    -- Otra unión simultánea del mismo usuario ganó la carrera (evento_miembros_un_evento_por_usuario).
    RETURN jsonb_build_object('resultado', 'en_otro_evento');
  END;

  RETURN jsonb_build_object(
    'resultado', 'unido', 'evento_id', v_evento.id, 'titulo', v_evento.titulo, 'rol', v_rol
  );
END;
$$;

-- Abandonar el evento actual (no hace nada si no pertenece a ninguno).
CREATE OR REPLACE FUNCTION abandonar_evento() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Necesitas iniciar sesión para abandonar un evento' USING ERRCODE = '42501';
  END IF;

  UPDATE evento_miembros SET deleted_at = now()
  WHERE user_id = auth.uid() AND deleted_at IS NULL;
END;
$$;

-- Finalizar un evento: solo su organizador. En la misma transacción el evento queda con
-- finalizado_at y todos sus miembros salen (deleted_at).
CREATE OR REPLACE FUNCTION finalizar_evento(p_evento_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT es_organizador(p_evento_id) THEN
    RAISE EXCEPTION 'Solo el organizador puede finalizar el evento' USING ERRCODE = '42501';
  END IF;

  UPDATE eventos SET finalizado_at = COALESCE(finalizado_at, now()) WHERE id = p_evento_id;

  UPDATE evento_miembros SET deleted_at = now()
  WHERE evento_id = p_evento_id AND deleted_at IS NULL;
END;
$$;

-- EXECUTE solo para authenticated (sin sesión, la llamada falla por permisos).
REVOKE EXECUTE ON FUNCTION is_admin(), es_organizador(uuid), es_miembro(uuid),
  unirse_a_evento(text), abandonar_evento(), finalizar_evento(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_admin(), es_organizador(uuid), es_miembro(uuid),
  unirse_a_evento(text), abandonar_evento(), finalizar_evento(uuid)
  TO authenticated;

-- 10. RLS de `users`: UPDATE de la propia fila o un ADMIN (sustituye a la de 0004).
DROP POLICY IF EXISTS users_update ON users;
CREATE POLICY users_update ON users FOR UPDATE TO authenticated
  USING (id = auth.uid() OR is_admin())
  WITH CHECK (id = auth.uid() OR is_admin());

-- 11. RLS de `eventos` (sustituye a las de 0001): el organizador y los miembros activos.
DROP POLICY IF EXISTS eventos_select ON eventos;
DROP POLICY IF EXISTS eventos_insert ON eventos;
DROP POLICY IF EXISTS eventos_update ON eventos;
CREATE POLICY eventos_select ON eventos FOR SELECT TO authenticated
  USING (organizador_id = auth.uid() OR es_miembro(id));
CREATE POLICY eventos_insert ON eventos FOR INSERT TO authenticated
  WITH CHECK (is_admin() AND organizador_id = auth.uid());
CREATE POLICY eventos_update ON eventos FOR UPDATE TO authenticated
  USING (organizador_id = auth.uid())
  WITH CHECK (organizador_id = auth.uid());

-- 12. RLS de `stands`: SELECT por organizador o pertenencia (sustituye a la de 0003).
--     INSERT y UPDATE no cambian en esta spec.
DROP POLICY IF EXISTS stands_select ON stands;
CREATE POLICY stands_select ON stands FOR SELECT TO authenticated
  USING (evento_id IS NOT NULL AND (es_organizador(evento_id) OR es_miembro(evento_id)));

-- 13. RLS de `evento_miembros` (sustituye a las de 0004). Sin INSERT desde el cliente
--     (solo vía RPC) y sin DELETE. El organizador cambia roles.
DROP POLICY IF EXISTS evento_miembros_select ON evento_miembros;
DROP POLICY IF EXISTS evento_miembros_insert ON evento_miembros;
DROP POLICY IF EXISTS evento_miembros_update ON evento_miembros;
CREATE POLICY evento_miembros_select ON evento_miembros FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR es_organizador(evento_id) OR es_miembro(evento_id));
CREATE POLICY evento_miembros_update ON evento_miembros FOR UPDATE TO authenticated
  USING (es_organizador(evento_id))
  WITH CHECK (es_organizador(evento_id));

-- 14. is_staff() ya no se usa (sustituida por is_admin()).
DROP FUNCTION IF EXISTS is_staff();

COMMIT;
