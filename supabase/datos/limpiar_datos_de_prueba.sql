-- Limpieza de los datos de prueba del evento demo (Spec 17). De un solo uso: lo ejecutan los
-- organizadores desde el SQL Editor, después de la 0023, la 0024 y seed.sql. Es idempotente y va
-- en una transacción: si algo falla no cambia nada.
--
--   · Borrado lógico de los logros de prueba («Prueba TASK-42 …», «Cago en dio») y de cualquier
--     logro de una sala VIP o de un estand situado en ella (las salas VIP no tienen logros ni
--     pegatina).
--   · Logros con nombre representativo: uno por estand demo y por sala fuera de la sala VIP (los
--     de seed.sql).
--   · Nombres representativos para los estands y salas de prueba creados durante las pruebas.
--
-- updated_at lo fija el trigger: los móviles bajan los cambios en la siguiente sincronización.

BEGIN;

-- 1. Logros representativos (los mismos que seed.sql).
INSERT INTO public.event_achievements (id, evento_id, stand_id, zone_id, nombre, descripcion) VALUES
    ('d8000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', NULL, 'Primer contacto', 'Sella el estand de Tech Solutions.'),
    ('d8000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000002', NULL, 'Mente artificial', 'Supera el quiz de AI & Data Lab.'),
    ('d8000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000003', NULL, 'Huella verde', 'Sella el estand de Rincón Sostenible.'),
    ('d8000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-000000000001', NULL, 'd2000000-0000-4000-8000-000000000001', 'Explorador del pabellón', 'Escanea la pegatina del Pabellón General.'),
    ('d8000000-0000-4000-8000-000000000007', '00000000-0000-4000-8000-000000000001', NULL, 'd2000000-0000-4000-8000-000000000003', 'Detrás del telón', 'Escanea la pegatina del Backstage Staff.')
ON CONFLICT (id) DO NOTHING;

-- 2. Logros de prueba y de salas VIP. Va después de crear los representativos: si un estand
-- demo queda en la sala VIP (las salas se pueden redibujar), su logro también se retira.
UPDATE public.event_achievements AS a
SET deleted_at = now()
WHERE a.deleted_at IS NULL
  AND a.evento_id = '00000000-0000-4000-8000-000000000001'
  AND (
    a.nombre LIKE 'Prueba TASK-42%'
    OR a.nombre = 'Cago en dio'
    OR EXISTS (
      SELECT 1 FROM public.zones AS z WHERE z.id = a.zone_id AND z.required_role = 'VIP'
    )
    -- Logros de un estand situado en una sala VIP (p. ej. los «Lounge» de Lounge Partners).
    OR EXISTS (
      SELECT 1 FROM public.stands AS s JOIN public.zones AS z ON z.id = s.zone_id
      WHERE s.id = a.stand_id AND z.required_role = 'VIP'
    )
  );

-- 3. Estands de prueba con nombre representativo (solo los activos del evento demo).
UPDATE public.stands AS s
SET name = x.nuevo
FROM (VALUES
    ('Anatop At', 'Salud Digital'),
    ('Asco', 'Ciberseguridad'),
    ('Pipipupucheck', 'Realidad Virtual')
) AS x(viejo, nuevo)
WHERE s.name = x.viejo AND s.deleted_at IS NULL
  AND s.evento_id = '00000000-0000-4000-8000-000000000001';

-- 4. Salas de prueba con nombre representativo.
UPDATE public.zones AS z
SET name = x.nuevo
FROM (VALUES
    ('Prueba QA sala', 'Sala de Conferencias'),
    ('Sala al 69%', 'Auditorio A'),
    ('Sala al 70%', 'Auditorio B'),
    ('Sala al 94%', 'Taller Maker'),
    ('Sala al 95%', 'Sala de Demos'),
    ('Aforo inválido', 'Sala de Prensa'),
    ('Sala de personal 1', 'Sala de personal')
) AS x(viejo, nuevo)
WHERE z.name = x.viejo AND z.deleted_at IS NULL
  AND z.evento_id = '00000000-0000-4000-8000-000000000001';

-- 5. Comprobación: no queda ningún logro de prueba ni de sala VIP activo.
SELECT count(*) AS logros_de_prueba_activos
FROM public.event_achievements AS a
LEFT JOIN public.zones AS z ON z.id = a.zone_id
LEFT JOIN public.stands AS s ON s.id = a.stand_id
LEFT JOIN public.zones AS sz ON sz.id = s.zone_id
WHERE a.deleted_at IS NULL
  AND (a.nombre LIKE 'Prueba TASK-42%' OR a.nombre = 'Cago en dio'
       OR z.required_role = 'VIP' OR sz.required_role = 'VIP');

COMMIT;
