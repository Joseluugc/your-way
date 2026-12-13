# Diagramas entidad-relación

Modelo de datos de Your Way (TASK-78). Va en el **Anexo II.2** de la memoria. Es el mismo que el de la sección *Base de datos* del [`README.md`](../../README.md), que es la fuente: si cambia el esquema, se actualiza allí y se copia aquí.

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

Imagen exportada: [`entidad-relacion-nucleo.png`](entidad-relacion-nucleo.png).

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

*Figura A. Diagrama entidad-relación del núcleo: usuarios, eventos y membresía, estands y salas, etiquetas NFC (pulseras y pegatinas), contactos, accesos y avisos.*

## Gamificación, pasaporte, valoraciones y premios

Imagen exportada: [`entidad-relacion-gamificacion.png`](entidad-relacion-gamificacion.png).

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
    eventos ||--o{ user_achievements : ""
    stands ||--o{ event_achievements : "logros"
    zones ||--o{ event_achievements : "logros"
    eventos ||--o{ event_achievements : ""
    event_achievements |o--o{ user_achievements : "conseguido"
    eventos ||--o{ prize_tiers : "tramos de premio"
    prize_tiers ||--o{ prize_deliveries : "entregado"
    eventos ||--o{ prize_deliveries : ""
    users ||--o{ prize_deliveries : "recibe (UK por evento)"
    eventos ||--o{ roulette_spins : ""

    factions {
        uuid id PK
        uuid evento_id FK
        string name
        string color_hex
    }
    attendee_factions {
        uuid id PK
        uuid user_id "UK con evento_id"
        uuid evento_id FK
        uuid faction_id FK
    }
    stand_trivia {
        uuid id PK
        uuid stand_id FK, UK
        string question
        json options_json "3 opciones"
        int correct_option_index
        int bonus_xp
    }
    user_stamps {
        uuid id PK
        uuid user_id "UK con stand_id"
        uuid stand_id FK
        uuid evento_id FK
        string zone_level_at_scan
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
        uuid faction_id FK
        uuid evento_id FK
        enum source_type "STAMP | TRIVIA | RATING | ACHIEVEMENT | ROULETTE"
        uuid reference_id "UK con source_type"
        int final_xp
    }
    user_achievements {
        uuid id PK
        uuid user_id
        uuid evento_id FK
        enum code "EARLY_BIRD | EXPERT_CRITIC | SPEEDRUNNER | CRITICO_BRONCE | CRITICO_PLATA | CRITICO_ORO, o NULL"
        uuid achievement_id FK "logro configurable, UK con user_id"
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
        uuid user_id
        uuid evento_id FK
        int trigger_stamp_count
        enum status "PENDING | SPUN | CONSUMED | CLAIMED"
        enum reward_type
    }
    gamification_config {
        uuid evento_id PK, FK
        int spin_every_n_stamps
        json roulette_weights_json
    }
```

*Figura B. Diagrama entidad-relación de la gamificación: sellos, logros, valoraciones, tramos y entregas de premio.*

## Retos de los stands

Imagen exportada: [`entidad-relacion-retos.png`](entidad-relacion-retos.png).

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

*Figura C. Diagrama entidad-relación de los retos: un quiz y un minijuego como máximo por estand, e intentos de cada asistente.*
