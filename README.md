# Your Way

Plataforma de gestión de eventos y festivales basada en **pulseras NFC** y diseñada para funcionar **sin conexión (offline-first)**. Proyecto de la asignatura ISM.

## ¿Qué hace?

La pulsera NFC es el identificador único de cada asistente. A partir de ella el sistema ofrece:

- **Pulsera personal:** cada miembro vincula su propia pulsera desde su móvil, sin conexión y sin que nadie lo acredite en la entrada. Puede cambiarla o desvincularla (también si la ha perdido); al finalizar el evento se liberan todas.
- **Intercambio de contactos (lead retrieval):** escanear la pulsera de otra persona guarda su contacto al instante; su ficha muestra correo y teléfono solo si comparte su contacto.
- **Gamificación ("Passport to Prizes"):** las pegatinas NFC de los estands otorgan sellos, a veces tras superar un reto (quiz o minijuego); los estands y las salas dan logros, y a la salida se entrega el premio del tramo alcanzado.
- **Control de acceso y aforo:** puertas por sala con la pulsera, zonas restringidas por rol (VIP, Staff…) y ocupación por sala en tiempo real.
- **Feedback de estands y del evento:** valoración de 1 a 5 estrellas y ranking público.
- **Mapa, aforo y notificaciones:** plano 2D interactivo con semáforo de ocupación y avisos de la organización.
- **Eventos con QR:** un administrador crea su evento (también sin conexión) con un QR y un código para asistentes y otro para staff; cada persona entra con el rol del código que usa y el administrador asigna VIP y expositores.
- **Dashboard del organizador:** estadísticas locales (usuarios por rol, sellos y valoraciones por estand, leads, ocupación por zona).

Todas las lecturas y cambios se guardan primero en SQLite local y se sincronizan con **Supabase** cuando hay conexión.

### Estado actual

Todas las funcionalidades previstas están implementadas.

| Funcionalidad | Estado |
|---|---|
| Base local SQLite (esquema, datos de ejemplo) | ✅ |
| Dashboard del organizador y creación de eventos | ✅ |
| Sincronización de `eventos` con Supabase (Spec 07) | ✅ |
| Plano 2D, aforo por zona con semáforo, alertas y gestión de estands STAFF (Spec 03) | ✅ |
| Sincronización de plano, estands y logs de aforo con Supabase | ✅ |
| Auditoría, UUID y datos de demo comunes local/Supabase (Spec 06) | ✅ |
| Login con email y contraseña, roles y pestañas por rol (Spec 08) | ✅ |
| Unión a eventos por código y QR, roles por evento, abandonar y finalizar (Spec 09b) | ✅ |
| Lectura y escritura NFC (Spec 02) | ✅ Lector real y simulado; la prueba de concepto (pestaña *NFC*) solo aparece en desarrollo |
| Gamificación y pasaporte (Spec 04, 09a, 10) | ✅ Sellos por NFC, pasaporte con progreso y logros, bus de eventos |
| Control de accesos en puertas (Spec 05) | ✅ Pestaña *Puertas* con la pulsera y sincronización de entradas y salidas |
| Evento con aforo y plano propio (Spec 11) | ✅ |
| Salas con polígono, fases del evento, logros y premios de salida (Spec 12) | ✅ |
| Retos de los stands: quiz o minijuego antes del sello, pestaña «Mi stand» del expositor (Spec 13) | ✅ |
| Catálogo de minijuegos del reto: seis juegos de arcade-vault, sin conexión (Spec 13b) | ✅ |
| Valoraciones de estands y del evento, ranking (Spec 14a y 14b) | ✅ |
| Pulsera personal (vincular, cambiar y desvincular), contactos B2B, perfil y miembros (Spec 15) | ✅ |
| Pegatinas NFC de los estands (Spec 16) | ✅ |
| Quiz y juego por estand, pegatinas de sala, sin XP, avisos flotantes y logros visibles (Spec 17) | ✅ |
| Estética arcade neón y movimiento (Spec 18) | ✅ |

## Stack

| Capa | Tecnología |
|---|---|
| App móvil | React Native 0.88, Expo 58, Expo Router, TypeScript estricto |
| Navegación | Expo Router: `login`; `unirse` y `unirse-qr` para un `USER` sin evento; pestañas según el perfil (`ADMIN` y `STAFF` del evento: *Resumen*, *Mapa*, *Puertas*, más *Miembros* el `ADMIN` y *Contactos* el `STAFF`; `ATTENDEE`, `VIP` y `EXHIBITOR`: *Pasaporte*, *Escáner*, *Mapa*, *Contactos*, más *Mi stand* el `EXHIBITOR`; todos: *Perfil*); rutas de pila `pulsera`, `reto/[standId]` y `salida` |
| Almacenamiento local | SQLite (`expo-sqlite`, BD `your-way-v2.db`) |
| Backend | Supabase (PostgreSQL + RLS, Auth con email y contraseña) vía `@supabase/supabase-js` |
| Conectividad | `expo-network` (resincroniza al recuperar conexión) |
| Mapa | `react-native-svg` |
| Notificaciones | `expo-notifications` |
| NFC | `react-native-nfc-manager` (requiere development build) |
| Minijuegos | `react-native-webview` (incluido en Expo Go) con HTML empaquetado con `esbuild` |
| QR y códigos de evento | `react-native-qrcode-svg` (mostrar), `expo-camera` (escanear, requiere development build), `expo-crypto` (generar códigos sin conexión) |
| Plano del evento | `expo-image-picker` (elegir la imagen) y Supabase Storage (bucket privado `event-maps`) |
| Estilo | Tema arcade neón en `src/theme`, fuentes Silkscreen y Bungee (`expo-font`), animaciones con `Animated` |

## Estructura del repositorio

```
your-way/
├── app-eventos/        # App móvil (Expo)
│   ├── src/app/        # Rutas (Expo Router): `login`, `unirse`, `unirse-qr`, `pulsera`, `reto/`, `salida` y `(tabs)/` (index, mapa, puertas, miembros, pasaporte, escaner, contactos, mi-stand, perfil, nfc)
│   ├── src/screens/    # Pantallas: login, unirse (código y QR), Resumen, crear y editar evento, mapa, puertas, premio de salida, pasaporte, escáner, reto, contactos, miembros, mi stand, mi pulsera, perfil, PoC NFC
│   ├── src/components/ # Componentes de UI (plano SVG, primitivas arcade en `ui/`, minijuegos, editores de retos y logros…)
│   ├── src/theme/      # Tokens de color, fuentes y bordes (Spec 18)
│   ├── src/minijuegos/ # HTML generado de los minijuegos (no se edita a mano)
│   ├── minijuegos/     # Fuente de los minijuegos (copia de arcade-vault + runtime de la WebView)
│   ├── scripts/        # build-minijuegos.mjs (esbuild)
│   ├── src/hooks/      # Hooks que conectan UI y persistencia
│   ├── src/domain/     # Lógica sin React Native (auth, eventos, map, nfc, b2b, gamification, retos, minijuegos, events, sync…)
│   ├── src/database/   # Esquema SQLite y repositorios
│   ├── src/sync/       # Adaptadores Supabase (eventos, plano, mapa, auth, membresía, perfil, pulseras, pegatinas, leads, accesos, gamificación, premios)
│   ├── src/nfc/        # Lectores NFC: real (`react-native-nfc-manager`), simulado y automático
│   ├── src/lib/        # Cliente Supabase y adaptadores de sistema
│   ├── src/utils/      # Utilidades de UI (avisos y confirmaciones)
│   ├── src/providers/  # AuthProvider, SyncProvider, GamificationProvider (con AvisosRecompensaProvider), NotificationProvider, NfcReaderProvider
│   ├── tests/          # Tests del dominio (node:test)
│   └── __tests__/      # Tests con Jest (componentes, navegación, sync)
├── supabase/           # Migraciones (`0001`–`0025`), seeds, limpieza de datos de prueba, scripts de verificación y README de la base central
├── specs/              # Especificaciones (Spec 01–18)
├── docs/diagramas/     # Diagramas de la memoria (ER, clases, secuencia, estados, casos de uso, navegación UWE) y burndown
├── spec.md             # Especificación general del sistema
├── plan.md             # Hoja de ruta por fases
├── tasks.md            # Product backlog de la Fase 1
├── constitution.md     # Reglas, stack y acuerdos del equipo
├── schema.sql          # Esquema PostgreSQL base del backend
├── CLAUDE.md           # Guía técnica detallada para Claude Code
├── .github/            # CI (`workflows/ci.yml`) y skills de Spec Kit / Copilot
└── .specify/           # Plantillas y scripts de Spec Kit
```

## Arquitectura

Arquitectura hexagonal con DDD: la lógica de negocio (`src/domain`) no depende de React Native; la UI y los hooks de persistencia están separados siguiendo un patrón Presenter/MVC. Cada cambio local se marca `pending` y se sube a Supabase en la siguiente sincronización; la bajada es incremental por `updated_at` (fijado por el servidor). Un fallo de red (o no tener sesión iniciada) nunca bloquea la app: los datos quedan pendientes y se reintentan al volver la conexión.

Solo necesitan red las operaciones que debe decidir el servidor y que nunca se encolan: iniciar sesión, unirse a un evento o abandonarlo, abrirlo y finalizarlo, gestionar miembros, editar el perfil, borrar estands o salas y entregar los premios de salida.

Diagramas en [`docs/diagramas/`](docs/diagramas/):

| Tipo | Diagramas |
|---|---|
| Casos de uso | [Asistente](docs/diagramas/casos-uso-asistente.md), [gestión del evento](docs/diagramas/casos-uso-gestion.md) |
| Clases | [Dominio y puertos](docs/diagramas/clases-dominio.md) |
| Secuencia | [Sellar un estand con reto](docs/diagramas/secuencia-sello-reto.md), [control de puertas](docs/diagramas/secuencia-puertas.md), [sincronización](docs/diagramas/secuencia-sincronizacion.md), [valorar un estand](docs/diagramas/secuencia-valoracion.md) |
| Estados | [Evento](docs/diagramas/estados-evento.md), [intento de un reto](docs/diagramas/estados-intento-reto.md), [sincronización](docs/diagramas/estados-sincronizacion.md) |
| Navegación (UWE) | [Pantallas por perfil](docs/diagramas/navegacion.md) |
| Datos | [Entidad-relación](docs/diagramas/entidad-relacion.md) |

## Base de datos

Mismo modelo en SQLite local y en Supabase; esquema completo en [`schema.sql`](schema.sql) (equivale a aplicar `supabase/migrations/0001` a `0025`). Los diagramas, con su imagen exportada para la memoria, también están en [`docs/diagramas/entidad-relacion.md`](docs/diagramas/entidad-relacion.md).

### Núcleo, accesos y autenticación

Las 8 tablas principales (`users`, `stands`, `zones`, `nfc_tags`, `stamps`, `ratings`, `leads`, `access_logs`) usan UUID v4 y llevan columnas de auditoría `created_at`, `updated_at` (cursor de sincronización, lo fija un trigger del servidor) y `deleted_at` (borrado lógico); se omiten en el diagrama.

```mermaid
erDiagram
    users ||--o{ stands : "es dueño de"
    users ||--o{ nfc_tags : "lleva pulsera"
    users ||--o{ stamps : "consigue"
    users ||--o{ ratings : "valora"
    users ||--o{ leads : "escanea / es escaneado"
    users ||--o{ access_logs : "entra / sale"
    users ||--o{ evento_miembros : "pertenece a"
    users |o--o{ eventos : "organiza"
    eventos ||--o{ evento_miembros : "tiene miembros"
    eventos |o--o{ stands : "agrupa"
    eventos |o--o{ nfc_tags : "pulseras y puntos del evento"
    eventos |o--o{ leads : "contactos del evento"
    zones |o--o{ stands : "contiene"
    stands ||--o{ nfc_tags : "punto NFC"
    stands ||--o{ stamps : "otorga"
    stands ||--o{ ratings : "recibe"
    zones ||--o{ nfc_tags : "checkpoint"
    zones ||--o{ access_logs : "registra"
    eventos ||--o{ notifications : "avisa"
    users |o--o{ notifications : "recibe"
    zones |o--o{ notifications : "aforo de la sala"
    users ||--o{ device_push_tokens : "registra"

    users {
        uuid id PK "= auth.uid()"
        string name
        string apellidos
        string email UK
        string telefono "E.164; solo por mi_perfil y contactos_de_mis_leads"
        enum role "ADMIN | USER (rol global)"
        string company "solo por mi_perfil y contactos_de_mis_leads"
        string linkedin_url "solo por mi_perfil y contactos_de_mis_leads"
        boolean compartir_contacto "empresa, LinkedIn, correo y teléfono en contactos_de_mis_leads"
    }
    eventos {
        uuid id PK
        string titulo
        timestamptz fecha_inicio
        timestamptz fecha_fin
        string ubicacion
        string descripcion
        string codigo UK "código de asistentes"
        string codigo_staff UK "código de staff"
        uuid organizador_id FK "ADMIN; un evento activo por ADMIN"
        int aforo_global "límite de miembros"
        string mapa_path "plano privado"
        timestamptz abierto_at "NULL = en preparación"
        timestamptz finalizado_at "NULL = activo"
        timestamptz updated_at "cursor de sync"
        timestamptz deleted_at "borrado lógico"
    }
    evento_miembros {
        uuid evento_id PK, FK
        uuid user_id PK, FK "un evento activo a la vez"
        enum rol "STAFF | ATTENDEE | VIP | EXHIBITOR"
    }
    stands {
        uuid id PK
        string name
        uuid owner_id FK
        uuid evento_id FK
        uuid zone_id FK
        float map_x
        float map_y
    }
    zones {
        uuid id PK
        string name
        int max_capacity
        int current_capacity
        enum required_role
        uuid evento_id FK
        float map_x "centroide"
        float map_y "centroide"
        json area_json "polígono normalizado 0-100"
        uuid creado_por FK
    }
    nfc_tags {
        uuid id PK
        string uid "UID físico; único por evento entre las activas"
        enum type "USER_WRISTBAND | STAND_POINT | ZONE_CHECKPOINT"
        uuid user_id FK "dueño de la pulsera; una activa por evento"
        uuid stand_id FK "pegatina: una activa por estand (0021)"
        uuid zone_id FK "pegatina: una activa por sala (0024)"
        uuid evento_id FK "trigger: estand, sala o membresía"
    }
    stamps {
        uuid id PK
        uuid user_id FK
        uuid stand_id FK
        timestamp scanned_at
    }
    ratings {
        uuid id PK
        uuid user_id FK
        uuid stand_id FK
        int score "1-5"
    }
    leads {
        uuid id PK
        uuid evento_id FK
        uuid scanner_user_id FK "quien escanea; el único que lo lee"
        uuid scanned_user_id FK "un contacto por pareja y evento"
        string tag_uid "UID de la pulsera leída"
        timestamptz scanned_at
    }
    access_logs {
        uuid id PK
        uuid user_id FK
        uuid zone_id FK
        enum action "ENTRY | EXIT"
        timestamp timestamp "UTC, sin zona"
    }
    notifications {
        uuid id PK
        uuid evento_id FK
        uuid recipient_user_id FK "NULL = aviso general"
        enum type "ORGANIZATION_NOTICE | SCHEDULE_CHANGE | CAPACITY_ALERT"
        string title
        string content
        uuid related_zone_id FK
    }
    device_push_tokens {
        uuid id PK
        uuid user_id FK "UK con expo_push_token"
        string expo_push_token
        string platform "android | ios | web"
    }
```

Autenticación y roles (Spec 08 y 09b): cada cuenta de Supabase Auth tiene su fila en `users` (trigger `handle_new_user`, siempre como `USER`); solo un `ADMIN` puede cambiar `role` (`proteger_role`). El rol en cada evento está en `evento_miembros.rol`: se entra con `codigo` (`ATTENDEE`) o `codigo_staff` (`STAFF`) mediante la RPC `unirse_a_evento`, se sale con `abandonar_evento` y el organizador cierra el evento con `finalizar_evento`. RLS: `eventos`, `stands` y `evento_miembros` solo visibles para el organizador y los miembros activos; una fila de `users` solo la ven la propia cuenta y quien comparte evento con ella (`comparte_evento_con`, `0025`), y por columnas: `telefono`, `company` y `linkedin_url` no se leen desde la API; sin `INSERT` en `evento_miembros` desde el cliente; el resto de tablas, `SELECT`/`INSERT`/`UPDATE` para `authenticated`. Nunca `DELETE`.

Pegatinas de estands y salas (Spec 16 y 17, `0021` y `0024`): `nfc_tags` guarda también las pegatinas (`STAND_POINT` con `stand_id`, `ZONE_CHECKPOINT` con `zone_id`); los índices únicos parciales `nfc_tags_punto_por_stand` y `nfc_tags_punto_por_zona` permiten una sola activa por estand y por sala, y las salas VIP no tienen pegatina. Accesos (`0022`): la RPC `accesos_de_evento` devuelve las entradas y salidas de todas las puertas con la persona, solo a quien controla las puertas; `access_logs.user_id` no se lee desde la API.

Pulseras y contactos (Spec 15, `0018` y `0025`): cada miembro vincula su propia pulsera (`nfc_tags` con `user_id = auth.uid()`) en un evento del que es miembro activo; desde la API solo puede liberarla (`deleted_at`), no reasignarla. Los miembros y el organizador leen las etiquetas de su evento; los puntos fijos los gestiona el `STAFF` o el `ADMIN` organizador. Un lead solo lo inserta quien escanea, siendo miembro activo, con un escaneado que también lo es y cuya pulsera (`tag_uid`) era la leída (`lead_valido`); cada uno lee solo sus leads, sin `UPDATE` ni `DELETE`. `finalizar_evento` libera en la misma transacción todas las pulseras del evento, y la RPC `miembros_de_eventos_gestionados()` da al `STAFF` y al `ADMIN` organizador los miembros activos con su rol para validar la pulsera en las puertas sin conexión.

### Gamificación, pasaporte y valoraciones (Spec 04 y 14a)

```mermaid
erDiagram
    eventos ||--o{ factions : "tiene"
    eventos ||--o| gamification_config : "configura"
    factions ||--o{ attendee_factions : "agrupa"
    factions |o--o{ xp_transactions : "suma a"
    stands ||--o| stand_trivia : "pregunta (sin uso, Spec 13)"
    stands ||--o{ user_stamps : "sella"
    stands ||--o{ stand_ratings : "recibe"
    eventos ||--o{ stand_ratings : ""
    eventos ||--o{ event_ratings : "recibe"
    users ||--o{ event_ratings : "valora"
    eventos ||--o{ user_stamps : ""
    eventos ||--o{ xp_transactions : ""
    eventos ||--o{ attendee_factions : ""
    eventos ||--o{ user_achievements : ""
    stands |o--o{ event_achievements : "logros"
    zones |o--o{ event_achievements : "logros"
    eventos ||--o{ event_achievements : ""
    event_achievements |o--o{ user_achievements : "conseguido"
    eventos ||--o{ prize_tiers : "tramos de premio"
    prize_tiers ||--o{ prize_deliveries : "entregado"
    eventos ||--o{ prize_deliveries : ""
    users ||--o{ prize_deliveries : "recibe (UK por evento)"
    users ||--o{ prize_deliveries : "entrega (entregado_por)"
    eventos ||--o{ roulette_spins : "tiradas"

    factions {
        uuid id PK
        uuid evento_id FK
        string name "UK con evento_id"
        string color_hex "#RRGGBB"
    }
    attendee_factions {
        uuid id PK
        uuid user_id "UK con evento_id"
        uuid evento_id FK
        uuid faction_id FK
        timestamptz assigned_at
    }
    stand_trivia {
        uuid id PK
        uuid stand_id FK, UK
        string question
        json options_json "3 opciones"
        int correct_option_index "0-2"
        int bonus_xp
    }
    user_stamps {
        uuid id PK
        uuid user_id "UK con stand_id"
        uuid stand_id FK
        uuid evento_id FK "trigger, del stand"
        timestamptz scanned_at
        enum zone_level_at_scan "available | medium | full | unavailable"
        numeric applied_multiplier
        enum trivia_result "PENDING | CORRECT | WRONG | TIMEOUT | SKIPPED"
    }
    stand_ratings {
        uuid id PK
        uuid user_id "UK con stand_id"
        uuid stand_id FK
        uuid evento_id FK "trigger, del stand"
        int stars "1-5"
    }
    event_ratings {
        uuid id PK
        uuid evento_id FK "UK con user_id"
        uuid user_id FK
        int stars "1-5"
        string comment "1-500, opcional"
    }
    xp_transactions {
        uuid id PK
        uuid user_id
        uuid faction_id FK "opcional"
        uuid evento_id FK
        enum source_type "STAMP | TRIVIA | RATING | ACHIEVEMENT | ROULETTE"
        uuid reference_id "UK con source_type"
        int base_xp
        numeric multiplier
        int final_xp "append-only"
    }
    user_achievements {
        uuid id PK
        uuid user_id
        uuid evento_id FK "trigger"
        enum code "EARLY_BIRD | EXPERT_CRITIC | SPEEDRUNNER | CRITICO_BRONCE | CRITICO_PLATA | CRITICO_ORO, o NULL"
        uuid achievement_id FK "o code, nunca los dos; UK con user_id"
        timestamptz unlocked_at
    }
    event_achievements {
        uuid id PK
        uuid evento_id FK "trigger, del stand o la sala"
        uuid stand_id FK "o zone_id, nunca los dos"
        uuid zone_id FK
        string nombre "1-60"
        string descripcion "<= 200, opcional"
        timestamptz deleted_at "quitar el logro"
    }
    prize_tiers {
        uuid id PK
        uuid evento_id FK
        int porcentaje_minimo "0-100, UK parcial por evento"
        string premio "1-100"
        timestamptz deleted_at "quitar el tramo"
    }
    prize_deliveries {
        uuid id PK
        uuid evento_id FK "UK con user_id"
        uuid user_id FK
        uuid prize_tier_id FK
        string premio "copia al entregar"
        int porcentaje "calculado en el servidor"
        uuid entregado_por FK
        timestamptz entregado_at
    }
    roulette_spins {
        uuid id PK
        uuid user_id "UK con evento_id y trigger_stamp_count"
        uuid evento_id FK
        int trigger_stamp_count
        enum status "PENDING | SPUN | CONSUMED | CLAIMED"
        enum reward_type "XP_200 | MULTIPLIER_1_5 | RAFFLE_TICKET | PHYSICAL_PRIZE, NULL si PENDING"
    }
    gamification_config {
        uuid evento_id PK, FK
        int spin_every_n_stamps
        json roulette_weights_json
    }
```

`xp_transactions` es un libro mayor append-only (sin `UPDATE` ni `DELETE`); desde la Spec 17 la app ya no da XP y la tabla queda sin uso. Las facciones (`factions`, `attendee_factions`) y la ruleta (`roulette_spins`, `gamification_config`) del diseño inicial siguen en el esquema, pero ninguna pantalla las usa. Las valoraciones (`stand_ratings`, `event_ratings`) también son inmutables. Los logros configurables de stands y salas (`event_achievements`, Spec 12) los editan el `STAFF` y el `ADMIN` organizador (`puede_gestionar_evento`) y los leen los miembros; no dan XP, y cada fila de `user_achievements` es una insignia fija (`code`) o un logro configurable (`achievement_id`), nunca las dos. Un logro de stand se consigue al sellarlo y uno de sala al registrar una entrada válida en la puerta; la persona lee y sube los suyos, y el `STAFF` o el `ADMIN` organizador pueden subir los de sala de un miembro (`puede_dar_logro`, Spec 12, US-12.5). Solo valora un `ATTENDEE`, `VIP` o `EXHIBITOR` del evento abierto (`puede_valorar_evento`); cada uno lee solo sus valoraciones, el organizador lee las `event_ratings` de su evento y la media de cada stand se obtiene con la RPC `ranking_stands`, sin exponer quién votó qué (Spec 14a). Los tramos de premio (`prize_tiers`, Spec 12) los configuran el `STAFF` y el `ADMIN` organizador y los leen los miembros; a la salida, la RPC `entregar_premio` recalcula el porcentaje de stands sellados en el servidor y guarda en `prize_deliveries` un solo premio por persona y evento, el del tramo más alto alcanzado (sin escritura directa desde el cliente; `consultar_premio` lo muestra antes de entregar).

### Retos de los stands (Spec 13)

```mermaid
erDiagram
    users |o--o{ stands : "expositor (owner_id)"
    stands ||--o{ stand_retos : "un reto activo por tipo"
    eventos ||--o{ stand_retos : ""
    stand_retos ||--o{ reto_intentos : "intentos"
    stands ||--o{ reto_intentos : ""
    eventos ||--o{ reto_intentos : ""
    users ||--o{ reto_intentos : "juega"

    stand_retos {
        uuid id PK
        uuid evento_id FK "trigger, del stand"
        uuid stand_id FK "UK parcial (stand_id, tipo) activo"
        enum tipo "CUESTIONARIO | MINIJUEGO"
        json preguntas_json "1-10 preguntas, 2-4 opciones"
        int aciertos_minimos
        int segundos_por_pregunta "5-120, opcional"
        string minijuego_id "catálogo de la Spec 13b"
        int puntuacion_minima "> 0"
        int limite_segundos "10-600, opcional"
        uuid creado_por FK "trigger"
        timestamptz deleted_at "quitar el reto"
    }
    reto_intentos {
        uuid id PK
        uuid reto_id FK
        uuid stand_id FK "trigger, del reto"
        uuid evento_id FK "trigger, del reto"
        uuid user_id FK
        enum resultado "SUPERADO | FALLADO | ABANDONADO"
        int aciertos "solo cuestionario"
        int puntuacion "solo minijuego"
    }
```

El expositor de un stand es `stands.owner_id`. Editan el reto el `STAFF` del evento, el `ADMIN` organizador y el `EXHIBITOR` dueño del stand (`puede_editar_reto`); lo leen el organizador y los miembros. `reto_intentos` es append-only: cada asistente inserta solo los suyos y los lee él o quien gestiona el evento. Superar el reto lo decide el móvil, sin red: el sello se crea en la misma transacción que el intento `SUPERADO`. Un stand puede tener un quiz y un juego a la vez (Spec 17): el asistente elige uno al sellar y el primer intento bloquea el otro; el quiz tiene 1 intento y el juego 3. El reto sustituye a la Micro-Trivia: `stand_trivia` sigue en el esquema, pero ya no se usa.

### Solo en local (SQLite, `your-way-v2.db`)

- `sync_status` en `eventos` (`'pending' | 'synced'`), `stands`, `stand_retos`, `event_achievements` y `prize_tiers` (`'PENDING' | 'SYNCED'`); `prize_deliveries` no se guarda en local; `synced` en las tablas de gamificación y en `reto_intentos` (cola de subida).
- `reto_intentos.en_curso`: el intento se guarda al empezar como `ABANDONADO` y en curso; solo se sube ya cerrado. Al abrir la app, los que quedaron a medias se cierran como `ABANDONADO`.
- `nfc_tags` y `leads` (Spec 15) no tienen FK a `users`, porque el `users` local no guarda a todos los miembros. La pulsera propia se vincula y se libera sin red: `nfc_tags.sync_status` (`'pending' | 'synced'`) marca lo que falta subir y `nfc_tags.rechazo` guarda por qué el servidor no aceptó una vinculación o una pegatina (`PULSERA_DE_OTRO`, `OTRA_PULSERA_ACTIVA`, `ESTAND_CON_OTRA_ETIQUETA`, `SALA_CON_OTRA_ETIQUETA`, `ETIQUETA_EN_USO`, `NO_PERMITIDA`). `leads` guarda además los datos de contacto que trae la sincronización (`contacto_nombre`, `contacto_apellidos`, `contacto_empresa`, `contacto_linkedin_url`, `contacto_email`, `contacto_telefono`, `contacto_actualizado_at`). Los índices únicos por evento solo cuentan las filas activas.
- `users.role` es el rol en el evento y `users.evento_id` el evento del que es miembro (lo rellena la sincronización del mapa desde `evento_miembros`): el Resumen solo cuenta los usuarios, estands, salas, accesos, leads y sellos (`user_stamps`) del evento activo.
- `local_sync_state` (cursores de bajada), `local_map_metadata`, `cached_notifications` y `evento_miembros_resumen_local` (último recuento de miembros, para verlo sin conexión). `notifications` y `device_push_tokens` solo existen en remoto. Los cursores son del dispositivo: al iniciar sesión otra cuenta (`yourway:ultimo-usuario`) se olvidan todos para hacer una bajada completa, sin tocar las filas pendientes.
- Cachés: `ranking_cache`, `faction_score_cache`, `zone_occupancy_cache` y `flash_mission_alerts`. La ocupación de zonas se calcula desde `access_logs`; no hay bonos de gamificación por zona.
- Migraciones versionadas con `PRAGMA user_version` en `src/database/initializeDatabase.ts`.

## Puesta en marcha

Requisitos: Node.js 24 o superior (la CI usa la 26) y npm; un proyecto Supabase; y Expo Go, un emulador o un móvil. Para usar el NFC y la cámara hace falta un móvil con un development build.

1. Prepara Supabase siguiendo [`supabase/README.md`](supabase/README.md): migraciones `0001`–`0025` (o `schema.sql`), `seed.sql` y, en desarrollo, `seed_auth.sql`. Desactiva *Allow anonymous sign-ins* y *Confirm email*. Para que alguien pueda crear eventos, ponle `role = 'ADMIN'` en *Table Editor → users* (quien se registra es `USER`).
2. Configura las credenciales en `app-eventos/.env.local`, a partir de la plantilla `.env.example`:

```bash
cd app-eventos
cp .env.example .env.local
```

   Abre `.env.local` y rellena los dos valores. Están en Supabase, en **Project Settings → API** (o en el botón **Connect** del panel):

   | Variable | Valor |
   | --- | --- |
   | `EXPO_PUBLIC_SUPABASE_URL` | *Project URL*, p. ej. `https://abcdefghijklmnop.supabase.co` |
   | `EXPO_PUBLIC_SUPABASE_KEY` | Clave pública *publishable* (`sb_publishable_…`) o *anon*. **Nunca** la *secret* ni la *service_role*. |

   `.env.local` está en `.gitignore`: cada miembro del equipo tiene el suyo y nunca se sube a git. Si falta algún valor, la app lo avisa al arrancar.

3. Instala y arranca:

```bash
npm install
npm start          # Expo dev server
npm run web        # abrir en el navegador
npm run android    # compilar e instalar un development build (o: npm run ios)
```

> La lectura NFC requiere un dispositivo físico con NFC y development build; en Expo Go, emulador o web, en desarrollo se usa un lector simulado que elige una etiqueta guardada. Escanear el QR del evento también requiere dispositivo físico y development build (`expo-camera`); sin cámara, se puede escribir el código que aparece debajo de cada QR.

En el proyecto de desarrollo, el evento de ejemplo *Presentación Your Way* usa los códigos `YWDEMO` (asistentes) y `YWSTAF` (staff). Con `seed_auth.sql` aplicado, el login muestra en desarrollo botones de acceso rápido a las cuentas de demo. Los usuarios, estands y UID de las etiquetas están en [`supabase/README.md`](supabase/README.md#datos-de-la-demo).

Para generar una APK instalable se usa EAS Build (perfiles en `app-eventos/eas.json`), con las dos variables de Supabase definidas en el entorno `preview` de EAS:

```bash
npx eas-cli build --profile preview --platform android
```

Otros comandos:

```bash
npm test             # todos los tests con Jest (componentes, pantallas, sincronización y dominio)
npm run test:domain  # solo los tests de dominio (node:test)
npx tsc --noEmit     # comprobación de tipos
npm run lint         # ESLint (expo lint)
npm run minijuegos:build  # regenera el HTML de los minijuegos tras cambiar su fuente
```

## Integración continua

Cada Pull Request a `main` y cada push a `main` ejecutan en GitHub Actions ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)), dentro de `app-eventos/`:

1. `npm ci`
2. `npm run test:domain`
3. `npx tsc --noEmit`
4. `npx expo lint`
5. `npm test` (Jest)

La CI no necesita las claves de Supabase: los tests no se conectan a la red. El resultado aparece en la propia Pull Request; si algún paso falla, la PR se marca en rojo con el detalle del error.

Por acuerdo del equipo, una PR se fusiona con la CI en verde; GitHub no lo impone, porque la regla de protección de `main` está desactivada.

## Hoja de ruta

Fases del proyecto, todas completadas:

1. **Arquitectura base y entorno:** repo, CI/CD, app multiplataforma, modelo de dominio, base local.
2. **Core NFC y gestión local:** lectura/escritura NFC, vinculación de pulseras, intercambio de contactos.
3. **Gamificación y aforo:** sellos, retos, logros y premios, permisos por zona, cálculo de aforo.
4. **Sincronización y analíticas:** servidor central, cola de sincronización, dashboard, notificaciones en tiempo real.

Detalle en [`plan.md`](plan.md), [`tasks.md`](tasks.md) y [`specs/`](specs/).

## Metodología y contribución

- **Scrum**, sprints de 1 semana, tareas en GitHub Projects vinculado a las issues. Avance del proyecto en el [burndown](docs/diagramas/burndown.md).
- **Feature branching:** `feature/TASK-XX-breve-descripcion`; los cambios a `main` entran por Pull Request.
- TypeScript con `strict: true`, sin `any`.

Reglas completas en [`constitution.md`](constitution.md).
