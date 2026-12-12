-- Verificación del perfil con apellidos y teléfono (0020). Ejecutar después de migrations/0020 y
-- seed.sql. Ana (ATTENDEE) ha escaneado a Luis y a Lucía en el evento demo.
-- Todos los cambios se deshacen al terminar. Resultado: una fila por caso; `ok` debe ser true
-- en todas.

CREATE OR REPLACE FUNCTION pg_temp.como(p_user_id uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE 'RESET ROLE';
  IF p_user_id IS NULL THEN
    PERFORM set_config('request.jwt.claims', '', true);
  ELSE
    PERFORM set_config('request.jwt.claims',
      json_build_object('sub', p_user_id, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
  END IF;
END;
$$;

DO $$
DECLARE
  ev     CONSTANT uuid := '00000000-0000-4000-8000-000000000001';
  ana    CONSTANT uuid := 'd1000000-0000-4000-8000-000000000001';
  luis   CONSTANT uuid := 'd1000000-0000-4000-8000-000000000002';
  lucia  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000003';

  res jsonb := '[]';
  n int := 0;
  v text;
  fila record;
BEGIN
  BEGIN
    -- Preparación (como postgres, sin RLS).
    PERFORM pg_temp.como(NULL);
    DELETE FROM public.leads WHERE scanner_user_id = ana;
    UPDATE public.users SET apellidos = 'Pérez', telefono = '+34600000002', compartir_contacto = true
      WHERE id = luis;
    UPDATE public.users SET apellidos = 'Martín', telefono = '+34600000003', compartir_contacto = false
      WHERE id = lucia;
    UPDATE public.users SET telefono = '+34600000001' WHERE id = ana;
    INSERT INTO public.leads (id, evento_id, scanner_user_id, scanned_user_id, tag_uid, scanned_at)
      VALUES (gen_random_uuid(), ev, ana, luis, '04A100000002', now()),
             (gen_random_uuid(), ev, ana, lucia, '04A100000003', now());

    -- 1. El teléfono no se lee desde la API.
    PERFORM pg_temp.como(ana);
    BEGIN
      PERFORM telefono FROM public.users WHERE id = luis;
      v := 'OK';
    EXCEPTION WHEN OTHERS THEN
      v := SQLSTATE;
    END;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'SELECT de users.telefono', 'esperado', '42501', 'obtenido', v);

    -- 2. El resto de columnas sí, salvo la empresa y el LinkedIn, que desde la 0025 tampoco se
    --    leen desde la API (lo comprueba verificacion/20).
    BEGIN
      PERFORM id, name, apellidos, email, role, compartir_contacto FROM public.users WHERE id = luis;
      v := 'OK';
    EXCEPTION WHEN OTHERS THEN
      v := SQLSTATE;
    END;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'SELECT de las demás columnas de users', 'esperado', 'OK', 'obtenido', v);

    -- 3. mi_perfil da el teléfono propio.
    SELECT * INTO fila FROM public.mi_perfil();
    v := CASE WHEN fila.telefono = '+34600000001' THEN 'OK' ELSE coalesce(fila.telefono, 'null') END;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'mi_perfil da el teléfono propio', 'esperado', 'OK', 'obtenido', v);

    -- 4. Quien comparte da apellidos, correo y teléfono.
    SELECT * INTO fila FROM public.contactos_de_mis_leads(ev) c WHERE c.scanned_user_id = luis;
    v := CASE WHEN fila.apellidos = 'Pérez' AND fila.telefono = '+34600000002' AND fila.email IS NOT NULL
              THEN 'OK' ELSE 'faltan datos de quien comparte' END;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Contacto que comparte: apellidos, correo y teléfono', 'esperado', 'OK', 'obtenido', v);

    -- 5. Quien no comparte da nombre y apellidos, sin correo ni teléfono.
    SELECT * INTO fila FROM public.contactos_de_mis_leads(ev) c WHERE c.scanned_user_id = lucia;
    v := CASE WHEN fila.apellidos = 'Martín' AND fila.telefono IS NULL AND fila.email IS NULL
              THEN 'OK' ELSE 'expone datos de quien no comparte' END;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Contacto que no comparte: sin correo ni teléfono', 'esperado', 'OK', 'obtenido', v);

    -- 6. Cada uno cambia su propio perfil.
    UPDATE public.users SET apellidos = 'Gómez Ruiz', telefono = '+34611111111' WHERE id = ana;
    v := CASE WHEN (SELECT telefono FROM public.mi_perfil()) = '+34611111111' THEN 'OK' ELSE 'no cambia' END;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'UPDATE del propio perfil', 'esperado', 'OK', 'obtenido', v);

    -- 7. Un teléfono mal formado se rechaza.
    BEGIN
      UPDATE public.users SET telefono = '12ab' WHERE id = ana;
      v := 'OK';
    EXCEPTION WHEN OTHERS THEN
      v := SQLSTATE;
    END;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Teléfono mal formado', 'esperado', '23514', 'obtenido', v);

    -- 8. Sin sesión no se ejecuta mi_perfil.
    PERFORM pg_temp.como(NULL);
    EXECUTE 'SET LOCAL ROLE anon';
    BEGIN
      PERFORM public.mi_perfil();
      v := 'OK';
    EXCEPTION WHEN OTHERS THEN
      v := SQLSTATE;
    END;
    EXECUTE 'RESET ROLE';
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'anon no ejecuta mi_perfil', 'esperado', '42501', 'obtenido', v);

    RAISE EXCEPTION 'fin_verificacion_15_perfil';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_15_perfil' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.perfil', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.perfil')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
