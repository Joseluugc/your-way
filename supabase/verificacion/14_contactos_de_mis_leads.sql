-- Verificación de la RPC contactos_de_mis_leads (Spec 15, US-15.5). Ejecutar después de
-- migrations/0019 y seed.sql. Ana (ATTENDEE) ha escaneado a Luis y a Lucía en el evento demo;
-- Diego (STAFF) no ha escaneado a nadie.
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
  diego  CONSTANT uuid := 'd1000000-0000-4000-8000-000000000009';
  lead_luis  CONSTANT uuid := 'e1900000-0000-4000-8000-000000000001';
  lead_lucia CONSTANT uuid := 'e1900000-0000-4000-8000-000000000002';

  res jsonb := '[]';
  n int := 0;
  v text;
  fila record;
BEGIN
  BEGIN
    -- Preparación (como postgres, sin RLS).
    PERFORM pg_temp.como(NULL);
    DELETE FROM public.leads WHERE scanner_user_id IN (ana, diego);
    UPDATE public.users SET company = 'Empresa de Luis', linkedin_url = 'https://linkedin.com/in/luis',
                            compartir_contacto = true
      WHERE id = luis;
    UPDATE public.users SET company = 'Empresa de Lucía', linkedin_url = 'https://linkedin.com/in/lucia',
                            compartir_contacto = false
      WHERE id = lucia;
    INSERT INTO public.leads (id, evento_id, scanner_user_id, scanned_user_id, tag_uid, scanned_at)
      VALUES (lead_luis, ev, ana, luis, '04A100000002', now()),
             (lead_lucia, ev, ana, lucia, '04A100000003', now());

    -- 1. Quien comparte su contacto da nombre, empresa y LinkedIn.
    PERFORM pg_temp.como(ana);
    SELECT * INTO fila FROM public.contactos_de_mis_leads(ev) c WHERE c.scanned_user_id = luis;
    v := CASE WHEN fila.name IS NOT NULL AND fila.company = 'Empresa de Luis'
                   AND fila.linkedin_url = 'https://linkedin.com/in/luis'
              THEN 'OK' ELSE 'faltan datos de quien comparte' END;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Contacto que comparte empresa y LinkedIn', 'esperado', 'OK', 'obtenido', v);

    -- 2. Quien no comparte da solo el nombre.
    SELECT * INTO fila FROM public.contactos_de_mis_leads(ev) c WHERE c.scanned_user_id = lucia;
    v := CASE WHEN fila.name IS NOT NULL AND fila.company IS NULL AND fila.linkedin_url IS NULL
              THEN 'OK' ELSE 'expone datos de quien no comparte' END;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Contacto que no comparte: solo el nombre', 'esperado', 'OK', 'obtenido', v);

    -- 3. Solo los contactos propios.
    PERFORM pg_temp.como(diego);
    v := CASE WHEN (SELECT count(*) FROM public.contactos_de_mis_leads(ev)) = 0
              THEN 'OK' ELSE 've contactos de los leads de otro' END;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Quien no ha escaneado a nadie no recibe contactos', 'esperado', 'OK', 'obtenido', v);

    -- 4. Un lead borrado deja de dar el contacto.
    PERFORM pg_temp.como(NULL);
    UPDATE public.leads SET deleted_at = now() WHERE id = lead_lucia;
    PERFORM pg_temp.como(ana);
    v := CASE WHEN (SELECT count(*) FROM public.contactos_de_mis_leads(ev)) = 1
              THEN 'OK' ELSE 'da el contacto de un lead borrado' END;
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'Un lead borrado no da el contacto', 'esperado', 'OK', 'obtenido', v);

    -- 5. Sin sesión no se puede llamar.
    PERFORM pg_temp.como(NULL);
    EXECUTE 'SET LOCAL ROLE anon';
    BEGIN
      PERFORM public.contactos_de_mis_leads(ev);
      v := 'OK';
    EXCEPTION WHEN OTHERS THEN
      v := SQLSTATE;
    END;
    EXECUTE 'RESET ROLE';
    n := n + 1; res := res || jsonb_build_object('n', n, 'caso', 'anon no ejecuta la RPC', 'esperado', '42501', 'obtenido', v);

    RAISE EXCEPTION 'fin_verificacion_14_contactos';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'fin_verificacion_14_contactos' THEN
      n := n + 1;
      res := res || jsonb_build_object('n', n, 'caso', 'Error inesperado: ' || SQLERRM,
                                       'esperado', '-', 'obtenido', SQLSTATE);
    END IF;
  END;
  PERFORM set_config('verificacion.contactos', res::text, false);
END;
$$;

SELECT r.n, r.caso, r.esperado, r.obtenido, r.esperado = r.obtenido AS ok
FROM jsonb_to_recordset(current_setting('verificacion.contactos')::jsonb)
  AS r(n int, caso text, esperado text, obtenido text)
ORDER BY r.n;
