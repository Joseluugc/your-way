# Diagramas entidad-relación

Modelo de datos de Your Way (TASK-78). Va en el **Anexo II.2** de la memoria. Es el mismo que el de la sección *Base de datos* del [`README.md`](../../README.md), que es la fuente: si cambia el esquema, se actualiza allí y se copia aquí. Las tres figuras (A, B y C) están dibujadas en Visual Paradigm.

Reflejan [`schema.sql`](../../schema.sql), que equivale a aplicar las migraciones `0001` a `0025` de `supabase/migrations/`. Respecto a la versión anterior (hasta la `0011`) incluyen:

- `0012` valoraciones: `stand_ratings.evento_id` y `event_ratings`.
- `0013` y `0023` retos: `stand_retos` (un reto activo por estand **y tipo**) y `reto_intentos`.
- `0014` y `0015` logros: `event_achievements` y `user_achievements.achievement_id`.
- `0016` premios: `prize_tiers` y `prize_deliveries`.
- `0017` sellos: RLS y subida de `user_stamps`.
- `0018` pulseras y contactos: `nfc_tags.evento_id` con UID único por evento y una pulsera activa por miembro; `leads.evento_id` y `leads.tag_uid`, un contacto por pareja y evento.
- `0019` y `0020` perfil: `users.compartir_contacto`, `apellidos` y `telefono`.
- `0021` y `0024` pegatinas: una activa por estand y una por sala.
- `0022` accesos: RPC `accesos_de_evento` (sin cambios de tablas).
- `0025` privacidad y pulseras (sin cambios de tablas): `company` y `linkedin_url` de `users` dejan de leerse desde la API (solo por `mi_perfil` y `contactos_de_mis_leads`), una fila de `users` solo la ven la propia cuenta y quien comparte evento con ella (`comparte_evento_con`), `finalizar_evento` libera las pulseras del evento y la RPC `miembros_de_eventos_gestionados()` da los miembros activos a quien controla las puertas.

Todas las claves son UUID v4. Las tablas núcleo llevan `created_at`, `updated_at` (cursor de sincronización, lo fija un trigger del servidor) y `deleted_at` (borrado lógico); se omiten en los diagramas. Las tablas que solo existen en el móvil (`local_sync_state`, cachés) se describen en el README.

## Núcleo, eventos, accesos y avisos

Está dibujado con Visual Paradigm Online (diagrama ER, notación de pata de gallo) y exportado a [`entidad-relacion-nucleo.png`](entidad-relacion-nucleo.png) con escala 200 %. Se exportó con borde 0, porque con borde 80 Visual Paradigm desplazaba el dibujo y cortaba el lado derecho y el de abajo. El margen lo dan dos celdas invisibles en las esquinas, y arriba a la derecha queda un hueco en blanco para que la marca de agua del plan gratuito no tape nada. No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.

![Diagrama entidad-relación del núcleo](entidad-relacion-nucleo.png)

**Pie de figura:** *Figura A. Diagrama entidad-relación del núcleo: usuarios, eventos y membresía, estands y salas, etiquetas NFC (pulseras y pegatinas), contactos, accesos y avisos.*

### Cómo leerlo

- **Entidades naranjas**: las 12 tablas del núcleo, con el mismo formato que en la Figura B. Cada fila tiene la marca de clave (`PK`, `FK`, `UK`), la columna, el tipo de PostgreSQL y, en gris y cursiva, la restricción o la nota. La clave primaria va subrayada.
- **Disposición**: `users` a la izquierda y `eventos` a la derecha, las dos de tamaño normal. Entre ellas, en una columna, las tablas que dependen de ellas. Las relaciones de `users` y `eventos` son ortogonales: salen por el lado de arriba (tablas de más arriba), por el de abajo (tablas de más abajo) o de frente (`stands`). Las que van más lejos salen más hacia fuera, para que no se crucen entre sí. Las relaciones entre tablas de la columna son verticales o van por un carril a su derecha.
- **Relaciones** en notación de pata de gallo; cada extremo indica cuántas filas de esa tabla participan:
  - `‖` (dos rayas): exactamente una. La clave foránea es `NOT NULL` (`evento_miembros` y `device_push_tokens.user_id`).
  - `o|` (círculo y raya): cero o una. La clave foránea admite `NULL`, como casi todas las del núcleo. Las filas activas suelen tenerla igualmente (lo exigen un `CHECK` o un trigger), pero la columna admite `NULL`.
  - `o<` (círculo y pata de gallo): cero o muchas.
- **«solo por RPC»** en `users`: `telefono`, `company` y `linkedin_url` no se leen desde la API (permisos por columna, `0020` y `0025`); solo los devuelven `mi_perfil()` y `contactos_de_mis_leads`.

### Decisiones de modelado

- **Cambios respecto al Mermaid anterior**, comprobados en [`schema.sql`](../../schema.sql):
  - Se añaden `stands.creado_por` y las relaciones «crea» de `users` con `stands` y con `zones`.
  - Se añade la relación `eventos`–`zones` («tiene salas», `zones.evento_id`), que faltaba aunque la clave foránea existe.
  - Las cardinalidades siguen la nulabilidad real de la columna: `stands`–`nfc_tags`, `zones`–`nfc_tags`, `users`–`stands`, `users`–`nfc_tags`, `users`–`stamps`/`ratings`/`leads`/`access_logs` y `eventos`–`notifications` pasan de `‖` a `o|`.
  - `leads` tiene dos relaciones con `users`, una por clave foránea: quien escanea (`scanner_user_id`) y quien es escaneado (`scanned_user_id`).
- **`stamps` y `ratings` son tablas heredadas**: la migración `0002` copió sus filas a `user_stamps` y `stand_ratings` (Figura B), que son las que usa la app. Se dibujan porque el esquema las sigue teniendo.
- **`evento_miembros` es 0..N por usuario**, aunque un usuario solo puede estar en un evento activo a la vez (índice único parcial `evento_miembros_un_evento_por_usuario`, nota en la tabla): las filas con `deleted_at` se conservan.
- Se omiten `created_at`, `updated_at` y `deleted_at`, que llevan todas las tablas del núcleo.

### Entidades

| Entidad | Para qué sirve | Notas verificadas en `schema.sql` y en la app |
|---|---|---|
| `users` | Cuenta de Supabase Auth con su perfil. | `id = auth.uid()`; la crea el trigger `handle_new_user` como `USER`. `role` es el rol global (`ADMIN`/`USER`); el rol en el evento está en `evento_miembros`. Una fila solo la ven la propia cuenta y quien comparte evento con ella (`comparte_evento_con`, `0025`). |
| `eventos` | Evento con sus dos códigos, aforo y plano. | Nace en preparación (`abierto_at = NULL`) y lo abre la RPC `abrir_evento`; `finalizado_at` solo lo cambia `finalizar_evento`. Un evento activo por `ADMIN` (`eventos_un_activo_por_admin`). |
| `evento_miembros` | Rol de cada usuario en el evento. | Clave `(evento_id, user_id)`. Sin INSERT desde el cliente: solo las RPC `SECURITY DEFINER` (`unirse_a_evento`…). |
| `stands` | Estand del mapa. | `zone_id` lo calcula la app con punto en polígono (`asignarSalaDeStand`); se borra con la RPC `borrar_stand`. |
| `zones` | Sala: polígono de 3 a 20 vértices con aforo. | `area_json` normalizado a 0–100; `map_x`/`map_y` son su centroide. Se borra con `borrar_sala`. |
| `nfc_tags` | Pulsera de un miembro o pegatina de un estand o una sala. | UID único por evento entre las activas; una pulsera activa por miembro y evento, una pegatina por estand (`0021`) y una por sala (`0024`). `evento_id` lo fija un trigger. |
| `leads` | Contacto B2B: una pulsera leída por otro miembro. | Uno por pareja y evento; solo lo lee quien escanea. Los datos del contacto llegan por `contactos_de_mis_leads`. |
| `access_logs` | Entrada o salida por la puerta de una sala. | `timestamp` en UTC sin zona; se bajan con la RPC `accesos_de_evento` (`0022`). |
| `notifications` | Aviso del evento, general o a una persona. | `recipient_user_id = NULL` es un aviso general; `related_zone_id` para las alertas de aforo. |
| `device_push_tokens` | Token push de cada dispositivo. | Único por `(user_id, expo_push_token)`. |
| `stamps`, `ratings` | Sellos y valoraciones del primer modelo. | Heredadas: sustituidas por `user_stamps` y `stand_ratings` en la `0002`. |

## Gamificación, pasaporte, valoraciones y premios

Está dibujado con Visual Paradigm Online (diagrama ER, notación de pata de gallo) y exportado a [`entidad-relacion-gamificacion.png`](entidad-relacion-gamificacion.png) con escala 200 % y borde 80. Arriba a la derecha queda un margen en blanco para que la marca de agua del plan gratuito no tape nada. No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo. Las columnas y relaciones son las del Mermaid de la sección *Gamificación, pasaporte y valoraciones* del [`README.md`](../../README.md).

![Diagrama entidad-relación de la gamificación](entidad-relacion-gamificacion.png)

**Pie de figura:** *Figura B. Diagrama entidad-relación de la gamificación: sellos, logros, valoraciones, tramos y entregas de premio.*

### Cómo leerlo

- **Entidades naranjas**: las 13 tablas de la gamificación. Cada fila tiene la marca de clave (`PK`, `FK`, `UK`), la columna, el tipo de PostgreSQL y, en gris y cursiva, la restricción o la nota (valores de un `CHECK`, unicidad compuesta, quién la rellena). La clave primaria va subrayada.
- **Barras grises** (`eventos`, `stands`, `zones` y `users`): son tablas del **núcleo**, dibujadas completas en la Figura A ([`entidad-relacion-nucleo.png`](entidad-relacion-nucleo.png)). Aquí solo aparecen como destino de las claves foráneas, con su `id` y la nota «tabla del núcleo (Figura A)», para no repetir sus columnas. Son alargadas a propósito: `eventos` se relaciona con 12 tablas y, como barra, cada relación baja en vertical hasta su tabla sin cruzarse con las demás.
- **Relaciones** en notación de pata de gallo; cada extremo indica cuántas filas de esa tabla participan:
  - `‖` (dos rayas): exactamente una. La clave foránea es obligatoria.
  - `o|` (círculo y raya): cero o una. La clave foránea admite `NULL` (`event_achievements.stand_id`/`zone_id`, `user_achievements.achievement_id`, `xp_transactions.faction_id`) o la relación es 1 a 0..1 (`gamification_config`, `stand_trivia`).
  - `o<` (círculo y pata de gallo): cero o muchas.
- La etiqueta de la línea es el nombre de la relación; las que van de `eventos` a cada tabla no la llevan cuando solo dicen «pertenece al evento».

### Decisiones de modelado

- **`user_id` sin relación con `users`**: en `user_stamps`, `stand_ratings`, `xp_transactions`, `user_achievements`, `roulette_spins` y `attendee_factions`, `user_id` no tiene clave foránea en [`schema.sql`](../../schema.sql) (son tablas del modelo offline de la Spec 04), así que no se dibuja la relación. Sí la tienen `event_ratings` y `prize_deliveries`.
- **Dos relaciones entre `users` y `prize_deliveries`**: quien recibe el premio (`user_id`, una entrega por persona y evento) y quien lo entrega (`entregado_por`).
- **Tablas sin uso que siguen en el esquema**: `stand_trivia` (la Micro-Trivia la sustituyen los retos de la Spec 13; el sello guarda siempre `trivia_result = 'SKIPPED'`) y `xp_transactions` (no se escribe desde la Spec 17, que retiró el XP). Se dibujan porque el esquema las tiene.
- Se omiten `created_at` y `updated_at`; `deleted_at` solo aparece donde quitar la fila es una acción del usuario (logros y tramos).

### Entidades

| Entidad | Para qué sirve | Notas verificadas en `schema.sql` y en la app |
|---|---|---|
| `user_stamps` | Sello de un asistente en un stand. | Uno por persona y stand. `evento_id` lo fija un trigger. Se sube con `syncGamification` porque `consultar_premio` y `entregar_premio` cuentan los sellos en el servidor (`0017`). |
| `stand_ratings` | Valoración de 1 a 5 estrellas de un stand. | Inmutable, una por persona y stand. `evento_id` lo fija un trigger y nunca se envía (Spec 14a). |
| `event_ratings` | Valoración del evento con comentario opcional. | Una por persona y evento (`0012`). |
| `event_achievements` | Logro configurable de un stand **o** de una sala. | `CHECK` de un solo origen; nombre 1–60, descripción ≤ 200; `evento_id` por trigger (`0014`). |
| `user_achievements` | Logro conseguido. | O una insignia fija (`code`, «Crítico de stands») o un logro configurable (`achievement_id`), nunca los dos; uno por persona y logro (`0015`). |
| `prize_tiers` | Tramo de premio de salida por porcentaje de stands sellados. | Porcentaje 0–100 sin repetir entre los activos del evento; premio 1–100 (`0016`). |
| `prize_deliveries` | Entrega del premio a la salida. | Solo la escribe la RPC `entregar_premio`, que calcula el porcentaje; una por persona y evento. No existe en local. |
| `factions`, `attendee_factions` | Facciones del evento y la de cada asistente. | Una facción por asistente y evento (Spec 04). |
| `xp_transactions` | Libro mayor de XP. | Append-only; un apunte por origen (`source_type`, `reference_id`). Sin escrituras desde la Spec 17. |
| `roulette_spins`, `gamification_config` | Tiradas de la ruleta y su configuración por evento. | `reward_type` es `NULL` mientras la tirada está `PENDING`; una tirada por persona, evento y número de sellos. |
| `stand_trivia` | Pregunta de trivia de un stand (3 opciones). | Una por stand. Sin uso desde la Spec 13. |

## Retos de los stands

Está dibujado con Visual Paradigm Online (diagrama ER, notación de pata de gallo) y exportado a [`entidad-relacion-retos.png`](entidad-relacion-retos.png) con escala 200 % y borde 80, con el mismo formato que la Figura B. Arriba a la derecha queda un margen en blanco para que la marca de agua del plan gratuito no tape nada. No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.

![Diagrama entidad-relación de los retos](entidad-relacion-retos.png)

**Pie de figura:** *Figura C. Diagrama entidad-relación de los retos: un quiz y un minijuego como máximo por estand, e intentos de cada asistente.*

### Cómo leerlo

- **Entidades naranjas**: `stand_retos` y `reto_intentos`, con el mismo formato que en las Figuras A y B: marca de clave (`PK`, `FK`), columna, tipo de PostgreSQL y, en gris y cursiva, la restricción o la nota. La clave primaria va subrayada.
- **Barras grises** (`stands`, `users` y `eventos`): tablas del núcleo, dibujadas completas en la Figura A. Están en una fila entre las dos tablas de los retos, de modo que cada relación sube a `stand_retos` o baja a `reto_intentos` sin cruzarse con las demás. La relación `stand_retos`–`reto_intentos` («intentos») rodea la figura por la izquierda.
- **Relaciones** en notación de pata de gallo:
  - `‖` (dos rayas): exactamente una. La clave foránea es `NOT NULL`.
  - `o|` (círculo y raya): cero o una. La clave foránea admite `NULL` (`stand_retos.creado_por` y `stands.owner_id`).
  - `o<` (círculo y pata de gallo): cero o muchas.
- Las relaciones con `eventos` y la de `stands` con `reto_intentos` no llevan nombre: solo dicen a qué evento o estand pertenece la fila, y esas columnas las rellena un trigger.

### Decisiones de modelado

- **Cambios respecto al Mermaid anterior**, comprobados en [`schema.sql`](../../schema.sql):
  - Se añade la relación «crea» entre `users` y `stand_retos` (`creado_por`, que admite `NULL` y la fija el trigger `fijar_campos_stand_reto` con `auth.uid()`).
  - Los tipos son los de PostgreSQL: `text` con `CHECK` (no `enum`), `jsonb`, `smallint` e `integer`.
  - Se anotan las restricciones que faltaban: `aciertos_minimos` va de 1 al número de preguntas, `aciertos` y `puntuacion` son `>= 0`, y el `CHECK` `stand_retos_tipo_coherente` obliga a rellenar solo las columnas del tipo (notas «solo CUESTIONARIO» y «solo MINIJUEGO»).
  - Se dibuja `reto_intentos.created_at`: la tabla es append-only y no tiene `updated_at` ni `deleted_at`.
- **`stands.owner_id` («expositor»)** es una relación del núcleo, pero se repite aquí porque decide quién edita los retos (el `EXHIBITOR` dueño del estand, además del `STAFF` y el `ADMIN` organizador).
- **`reto_intentos.stand_id` y `evento_id` son redundantes** con `reto_id`: los copia del reto el trigger `fijar_campos_reto_intento`. Se guardan para contar los intentos por persona y estand (`idx_reto_intentos_user_stand`) sin juntar tablas.
- **Un reto activo por estand y tipo**: índice único parcial `stand_retos_stand_tipo_key` `(stand_id, tipo) WHERE deleted_at IS NULL` (`0023`). Por eso la relación `stands`–`stand_retos` es 1 a 0..N: como mucho dos retos activos (un quiz y un minijuego), más los quitados.
- En el móvil, `reto_intentos` lleva además `en_curso` y `synced`, que no existen en remoto (solo suben los intentos con `en_curso = 0`).
- Se omiten `created_at` y `updated_at` de `stand_retos`.

### Entidades

| Entidad | Para qué sirve | Notas verificadas en `schema.sql` y en la app |
|---|---|---|
| `stand_retos` | Reto de un estand: un cuestionario o un minijuego del catálogo. | Lo editan el `STAFF`, el `ADMIN` organizador y el `EXHIBITOR` dueño (`RetosDelEstand`, `EditorRetoModal`). `evento_id` y `creado_por` los fija un trigger; `stand_id` no cambia. Se sincroniza con el mapa (`sync_status`); quitar el reto es `deleted_at`. |
| `reto_intentos` | Intento de un asistente. | Append-only. Lo corrige el móvil, sin red (`useRetoStand`); el servidor no valida respuestas. Intentos por tipo: quiz 1, juego 3 (`MAX_INTENTOS_POR_TIPO`). Sube con `syncGamification`, `ON CONFLICT (id) DO NOTHING`. |
