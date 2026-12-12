# Base de datos central (Supabase)

Base PostgreSQL alojada en Supabase. Es la copia compartida entre dispositivos; la app lee siempre de su SQLite local (ver Spec 07 y Spec 06).

## Orden de ejecución

Ejecutar en el **SQL Editor** de Supabase, en este orden:

| Paso | Fichero | Qué hace |
| --- | --- | --- |
| 1 | `migrations/0001_eventos_sync.sql` | Sincronización de `eventos` (Spec 07) |
| 2 | `migrations/0002_gamification.sql` | Tablas de gamificación (Spec 04) |
| 3 | `migrations/0003_core_audit.sql` | UUID, auditoría (`created_at`, `updated_at`, `deleted_at`), trigger de `updated_at`, índices y RLS de las 8 tablas principales (Spec 06) |
| 4 | `migrations/0004_auth_roles.sql` | Login con email y contraseña: `eventos.codigo`, `evento_miembros`, alta automática en `users` como `ATTENDEE`, protección de `role` y RLS por rol de `users` y `evento_miembros` (Spec 08) |
| 5 | `migrations/0005_eventos_roles_union.sql` | Roles por evento: `users.role` pasa a `ADMIN`/`USER` y `evento_miembros.rol` guarda `STAFF`/`ATTENDEE`/`VIP`/`EXHIBITOR`; `codigo_staff`, `organizador_id` y `finalizado_at` en `eventos`; un evento activo por `ADMIN` y un evento a la vez por usuario; RPC `unirse_a_evento`, `abandonar_evento` y `finalizar_evento`; RLS de `eventos`, `stands` y `evento_miembros` por organizador y pertenencia (Spec 09b) |
| 6 | `migrations/0006_spec03_realtime_notifications_zones.sql` | Vinculación de salas al evento, políticas RLS por pertenencia/organización, aforo Realtime sin exponer `user_id`, notificaciones y tokens push (Spec 03) |
| 7 | `migrations/0007_eventos_aforo_mapa.sql` | Aforo global positivo y ruta del plano del evento (Spec 11) |
| 8 | `migrations/0008_event_maps_capacity.sql` | Bucket privado `event-maps` y RLS de Storage; RPC `unirse_a_evento` serializada y limitada por `aforo_global` (Spec 11) |
| 9 | `migrations/0009_event_map_edit_policy.sql` | Impide editar eventos finalizados o borrados y conserva el borrado lógico del organizador (Spec 11) |
| 10 | `migrations/0010_task39_preparacion_y_areas.sql` | Apertura del evento, unión de asistentes bloqueada en preparación, salas poligonales y RLS de gestión (Spec 12, US-12.1 y US-12.2) |
| 11 | `migrations/0011_task40_stands_zones_delete.sql` | Autoría y borrado lógico protegido de stands/salas, RPCs de borrado y retirada de logros zonales (Spec 12, US-12.3) |
| 12 | `migrations/0012_valoraciones.sql` | Valoraciones protegidas: `stand_ratings.evento_id` (por trigger), tabla `event_ratings`, `puede_valorar_evento`, RLS sin UPDATE ni DELETE, RPC `ranking_stands` (media sin exponer votos) y códigos `CRITICO_*` en `user_achievements` (Spec 14a, US-14a.1) |
| 13 | `migrations/0013_retos_de_stands.sql` | Retos de los stands: tabla `stand_retos` (cuestionario o minijuego, uno activo por stand; `evento_id` y autor por trigger), `reto_intentos` append-only, `puede_editar_reto` (STAFF, ADMIN organizador o EXHIBITOR dueño del stand) y RLS sin DELETE (Spec 13) |
| 14 | `migrations/0014_logros_stands_salas.sql` | Logros configurables de stands y salas: tabla `event_achievements` (un solo origen, `evento_id` por trigger, RLS con `puede_gestionar_evento`, sin DELETE) y `user_achievements.achievement_id` (uno por persona y logro) (Spec 12, US-12.4) |
| 15 | `migrations/0015_logros_conseguidos.sql` | Logros conseguidos: `evento_id` de `user_achievements` por trigger, `puede_dar_logro` y RLS (la persona sus insignias y logros; el STAFF/ADMIN organizador, los logros de sala de un miembro al registrar su entrada); lectura solo propia o de quien gestiona el evento; sin UPDATE ni DELETE (Spec 12, US-12.5) |
| 16 | `migrations/0016_premios.sql` | Premios de salida: tabla `prize_tiers` (porcentaje 0–100 único entre los activos, RLS con `puede_gestionar_evento`, sin DELETE), `prize_deliveries` (una por persona y evento, solo lectura desde el cliente) y RPC `consultar_premio` y `entregar_premio`, que calculan el porcentaje en el servidor (Spec 12, US-12.7) |
| 17 | `migrations/0017_sellos_rls.sql` | Sellos en el servidor: `user_stamps.evento_id` por trigger desde el estand y RLS (INSERT solo de la propia persona si es miembro del evento; lectura propia o de quien gestiona el evento; sin UPDATE ni DELETE). La app sube los sellos para que el premio de salida los cuente (Spec 12, US-12.7) |
| 18 | `migrations/0018_pulseras_y_leads.sql` | Pulseras personales y contactos B2B: `nfc_tags.evento_id` (por trigger), un UID activo por evento y una pulsera activa por miembro, RLS (cada uno vincula su pulsera en un evento del que es miembro; los miembros leen las del evento; una pulsera solo se libera, no se reasigna); `leads.evento_id` y `tag_uid`, un contacto por evento, RLS de quien escanea (`lead_valido`), sin `UPDATE` ni `DELETE` (Spec 15) |
| 19 | `migrations/0019_contactos_de_mis_leads.sql` | Datos de contacto de los leads: `users.compartir_contacto` (activado por defecto) y RPC `contactos_de_mis_leads(evento_id)`, que da a quien escaneó el nombre de cada contacto y, si lo comparte, su empresa y su LinkedIn (Spec 15, US-15.5) |
| 20 | `migrations/0020_perfil_apellidos_telefono.sql` | Perfil: `users.apellidos` y `users.telefono` (formato E.164), alta con nombre, apellidos y teléfono, SELECT de `users` por columnas (el teléfono no se lee desde la API), RPC `mi_perfil()` y `contactos_de_mis_leads` con apellidos y, si se comparte, correo y teléfono |
| 21 | `migrations/0021_etiquetas_de_estand.sql` | Pegatinas NFC de los estands (Spec 16): índice `nfc_tags_punto_por_stand` (una pegatina activa por estand) y `borrar_stand` libera también la pegatina del estand borrado. La RLS de la 0018 ya deja al `STAFF` y al `ADMIN` organizador insertar y liberar los puntos fijos |
| 22 | `migrations/0022_accesos_de_puerta.sql` | Entradas y salidas de las puertas (Spec 05, US-5.2): RLS de `access_logs` (INSERT solo de quien controla las puertas del evento, `controla_puertas`, para un miembro activo; sin UPDATE ni DELETE; quita las políticas abiertas creadas a mano) y RPC `accesos_de_evento`, que da a ese staff los registros con la persona y la hora en UTC, por páginas `(updated_at, id)` |
| 23 | `migrations/0023_retos_por_tipo.sql` | Un reto activo por estand **y tipo** (Spec 17): `stand_retos_stand_key` pasa a `stand_retos_stand_tipo_key (stand_id, tipo)`, y borrado lógico del logro demo *Invitado VIP* |
| 24 | `migrations/0024_pegatinas_de_sala.sql` | Pegatinas NFC de las salas (Spec 17): índice `nfc_tags_punto_por_zona` (una pegatina activa por sala), libera las pegatinas de las salas VIP y `borrar_sala` libera también la pegatina de la sala borrada |
| 25 | `migrations/0025_pulseras_al_finalizar_y_miembros.sql` | Spec 15 (TASK-66): `finalizar_evento` libera todas las pulseras del evento; `company` y `linkedin_url` de `users` ya no se leen desde la API (solo por `contactos_de_mis_leads`); `users_select` solo deja ver la propia fila y las de quien comparte evento (`comparte_evento_con`); RPC `miembros_de_eventos_gestionados()`, que da al `STAFF` y al `ADMIN` organizador los miembros activos con su rol para la puerta sin red. Aplicarla con la app que ya no pide `company` ni `linkedin_url` |
| 26 | `seed.sql` | Datos de la demo en vivo (Spec 06), dos retos de stand (Spec 13; requiere la 0013), áreas de las salas, un logro por estand y por sala no VIP y tres tramos de premio (Spec 12; requiere la 0014 y la 0016), `evento_id` de las etiquetas NFC (Spec 15; requiere la 0018), organizadora y miembros del evento demo `YWDEMO` (sembrado explícitamente abierto) con su rol (Spec 08 y 09b) |
| 27 | `seed_auth.sql` | **Solo en el proyecto de desarrollo.** Cuentas de login de Elena (ADMIN), Ana (ATTENDEE), María (VIP), Carlos (EXHIBITOR), Irene (ADMIN), Hugo y Nora (USER) (Spec 08 y 09b) |

Comprobaciones en `verificacion/`: `01_estructura_y_seed.sql` (Spec 06), `02_rls.sql` (sin DELETE), `03_union_eventos.sql` (Spec 09b), `04_storage_aforo_global.sql` (Spec 11; verifica Storage y aforo), `05_task39_preparacion_zones.sql` (Spec 12; verifica apertura, preparación y permisos de salas) `06_task40_borrado_stands_zones.sql` (autoría, bloqueo REST y borrado de stands/salas), `07_valoraciones.sql` (Spec 14a), `08_retos.sql` (Spec 13), `09_logros.sql` (Spec 12, TASK-41), `10_logros_conseguidos.sql` (Spec 12, TASK-42) `11_premios.sql` y `12_sellos.sql` (Spec 12, TASK-44) `13_pulseras_y_leads.sql` y `14_contactos_de_mis_leads.sql` (Spec 15), `15_perfil.sql` (perfil) `16_etiquetas_de_estand.sql` (Spec 16), `17_accesos_de_puerta.sql` (Spec 05, puertas), `18_retos_por_tipo.sql` y `19_pegatinas_de_sala.sql` (Spec 17), `20_pulseras_al_finalizar_y_miembros.sql` (Spec 15, TASK-66); estas devuelven una fila por caso con `ok`, que debe salir `true` en todas. Las comprobaciones funcionales simulan usuarios y deshacen los cambios al terminar.

Limpieza de datos de prueba (Spec 17, una sola vez, tras la 0024 y `seed.sql`): `datos/limpiar_datos_de_prueba.sql` retira los logros de prueba y los de salas VIP, crea los logros representativos de la demo y renombra los estands y salas de prueba. Es idempotente y transaccional.

Tras aplicar `0004`, en el panel (*Authentication → Sign In / Providers*):

- Desactivar **Allow anonymous sign-ins**: la app ya no usa sesiones anónimas.
- Desactivar **Confirm email**: quien se registra entra directamente, siempre como `USER` (desde `0005`).

Roles (Spec 09b):

- **Global** (`users.role`): `ADMIN` crea y organiza un evento; `USER` se une a eventos. Para convertir a alguien en `ADMIN` se usa el panel (*Table Editor → users*); desde la API solo puede hacerlo otro `ADMIN`.
- **Por evento** (`evento_miembros.rol`): `STAFF` o `ATTENDEE` según el código con el que se une (`codigo_staff` o `codigo`); el organizador cambia el rol de cada miembro (así se asignan `VIP` y `EXHIBITOR`).
- El `ADMIN` no es miembro de su evento: lo ve por `eventos.organizador_id`.

### Alta de un organizador

No hay autoservicio: la persona crea su cuenta en la app y escribe a `i32gacoj@uco.es` desde el email de esa cuenta (enlace «Escríbenos» en la pantalla de unirse). Para darle el rol, en el SQL Editor:

```sql
-- 1. La cuenta existe y no es miembro activo de ningún evento (debe salir 0 en `eventos_activos`).
SELECT u.id, u.name, u.role,
       (SELECT count(*) FROM evento_miembros m
         WHERE m.user_id = u.id AND m.deleted_at IS NULL) AS eventos_activos
FROM users u
WHERE u.email = 'persona@ejemplo.com' AND u.deleted_at IS NULL;

-- 2. Darle el rol global de organizador.
UPDATE users SET role = 'ADMIN' WHERE email = 'persona@ejemplo.com' AND deleted_at IS NULL;
```

Si es miembro de un evento, que lo abandone antes: un `ADMIN` no puede ser miembro. Después cierra sesión y vuelve a entrar en la app, y ya puede crear su evento.

- `../schema.sql` es el esquema base completo, equivalente a aplicar las migraciones. Un cambio de esquema nuevo va en un fichero numerado nuevo; nunca se edita una migración ya aplicada.
- `seed.sql` es idempotente: usa UUID fijos e `INSERT … ON CONFLICT (id)`; el evento demo solo actualiza su `aforo_global` al valor definido por el seed.
- En modo desarrollo, la app carga los mismos datos con los mismos UUID (`app-eventos/src/database/demoSeedData.ts`). El test `app-eventos/tests/demoSeed.test.mjs` falla si `seed.sql` y ese fichero divergen.

## Datos de la demo

- 1 evento: *Presentación Your Way* (`00000000-0000-4000-8000-000000000001`), organizado por Elena, con código de asistentes `YWDEMO` y de staff `YWSTAF`.
- 13 usuarios: 2 `ADMIN` (Elena, organizadora del evento demo, e Irene, sin evento) y 11 `USER`. En el evento demo hay 9 miembros: 5 `ATTENDEE`, 2 `VIP`, 1 `STAFF` (Diego) y 1 `EXHIBITOR`. Hugo y Nora no tienen evento.
- 3 zonas: *Pabellón General* (300 personas, `ATTENDEE`), *Zona VIP & Lounge* (50, `VIP`) y *Backstage Staff* (20, `STAFF`), cada una con un área rectangular que no se solapa con las demás (Spec 12). Las salas ya sembradas sin área la reciben al volver a ejecutar el seed.
- 1 logro (Spec 12): *Primer contacto* en el estand *Tech Solutions*. Las salas son informativas, sin logros (la Spec 17 retiró *Invitado VIP*).
- 3 tramos de premio (Spec 12): 0 % *Pegatina*, 50 % *Taza* y 100 % *Camiseta*.
- 4 estands en el plano (coordenadas de 0 a 100).
- 16 etiquetas NFC, listadas abajo (Elena, `ADMIN`, no lleva pulsera; el UID `04:A1:00:00:00:08` queda libre).
- 119 registros de entrada (`access_logs`, sin usuario) para que el mapa muestre los tres niveles de aforo: Pabellón General al 20 % (verde), Zona VIP al 80 % (naranja) y Backstage al 95 % (rojo).

## UIDs NFC asignados

Grabar estos UIDs en las etiquetas físicas antes de la demo.

### Pulseras (`USER_WRISTBAND`)

| UID | Usuario | Rol en `YWDEMO` | UUID del usuario |
| --- | --- | --- | --- |
| `04:A1:00:00:00:01` | Ana Gómez | ATTENDEE | `d1000000-0000-4000-8000-000000000001` |
| `04:A1:00:00:00:02` | Luis Martín | ATTENDEE | `d1000000-0000-4000-8000-000000000002` |
| `04:A1:00:00:00:03` | Lucía Fernández | ATTENDEE | `d1000000-0000-4000-8000-000000000003` |
| `04:A1:00:00:00:04` | Pablo Ruiz | ATTENDEE | `d1000000-0000-4000-8000-000000000004` |
| `04:A1:00:00:00:05` | Sara Molina | ATTENDEE | `d1000000-0000-4000-8000-000000000005` |
| `04:A1:00:00:00:06` | María López | VIP | `d1000000-0000-4000-8000-000000000006` |
| `04:A1:00:00:00:07` | Javier Torres | VIP | `d1000000-0000-4000-8000-000000000007` |
| `04:A1:00:00:00:09` | Diego Castro | STAFF | `d1000000-0000-4000-8000-000000000009` |
| `04:A1:00:00:00:0A` | Carlos Ruiz | EXHIBITOR | `d1000000-0000-4000-8000-000000000010` |

### Puntos de estand (`STAND_POINT`)

| UID | Estand | Zona | Coordenadas (x, y) | UUID del estand |
| --- | --- | --- | --- | --- |
| `04:B1:00:00:00:01` | Tech Solutions | Pabellón General | (20, 62) | `d3000000-0000-4000-8000-000000000001` |
| `04:B1:00:00:00:02` | AI & Data Lab | Pabellón General | (42, 74) | `d3000000-0000-4000-8000-000000000002` |
| `04:B1:00:00:00:03` | Rincón Sostenible | Pabellón General | (66, 60) | `d3000000-0000-4000-8000-000000000003` |
| `04:B1:00:00:00:04` | Lounge Partners | Zona VIP & Lounge | (84, 78) | `d3000000-0000-4000-8000-000000000004` |

### Controles de zona (`ZONE_CHECKPOINT`)

| UID | Zona | Aforo máximo | Rol requerido | UUID de la zona |
| --- | --- | --- | --- | --- |
| `04:C1:00:00:00:01` | Pabellón General | 300 | ATTENDEE | `d2000000-0000-4000-8000-000000000001` |
| `04:C1:00:00:00:02` | Zona VIP & Lounge | 50 | VIP | `d2000000-0000-4000-8000-000000000002` |
| `04:C1:00:00:00:03` | Backstage Staff | 20 | STAFF | `d2000000-0000-4000-8000-000000000003` |

Los UIDs son hexadecimales: la décima pulsera es `0A`, no `10`.
