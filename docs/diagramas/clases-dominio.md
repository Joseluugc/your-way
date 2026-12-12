# Clases del dominio

Diagramas de clases del dominio de Your Way (TASK-68). Van en el **Anexo II** de la memoria. Son dos figuras:

1. **Modelo del dominio**: las entidades del evento y sus relaciones. Las imágenes exportadas son [`clases-dominio.png`](clases-dominio.png).
2. **Puertos y adaptadores**: las interfaces que define `src/domain/` y las clases de `src/database/`, `src/sync/` y `src/nfc/` que las implementan. La imagen exportada es [`clases-puertos.png`](clases-puertos.png).

Los atributos son los de los tipos de `src/domain/` (y de `database/eventQueries.ts` para el evento). Se omiten `created_at`, `updated_at` y `deleted_at`, que llevan casi todas las tablas, y el estado de sincronización, que se explica en [`estados-sincronizacion.md`](estados-sincronizacion.md).

## Figura 1. Modelo del dominio

```mermaid
---
config:
  layout: elk
---
classDiagram
    direction LR

    class Usuario {
        +UUID id
        +string name
        +string apellidos
        +string email
        +RolGlobal role
        +string telefono
        +bool compartir_contacto
    }
    class Evento {
        +UUID id
        +string titulo
        +Date fecha_inicio
        +Date fecha_fin
        +string codigo
        +string codigo_staff
        +int aforo_global
        +string mapa_path
        +Date abierto_at
        +Date finalizado_at
    }
    class MiembroEvento {
        +UUID evento_id
        +UUID user_id
        +RolEvento rol
    }
    class Sala {
        +UUID id
        +string name
        +int max_capacity
        +RolEvento required_role
        +MapAreaPoint[] area
    }
    class Stand {
        +UUID id
        +string name
        +float map_x
        +float map_y
        +UUID owner_id
        +UUID zone_id
    }
    class EtiquetaNfc {
        +UUID id
        +string uid
        +NfcTagType type
        +UUID user_id
        +UUID stand_id
        +UUID zone_id
        +string rechazo
    }
    class RetoStand {
        <<abstract>>
        +UUID id
        +UUID standId
        +TipoReto tipo
    }
    class RetoCuestionario {
        +PreguntaCuestionario[] preguntas
        +int aciertosMinimos
        +int segundosPorPregunta
    }
    class RetoMinijuego {
        +string minijuegoId
        +int puntuacionMinima
        +int limiteSegundos
    }
    class IntentoReto {
        +UUID id
        +UUID reto_id
        +UUID user_id
        +ResultadoIntento resultado
        +int aciertos
        +int puntuacion
        +bool en_curso
    }
    class Sello {
        +UUID id
        +UUID user_id
        +UUID stand_id
        +Date scanned_at
    }
    class Logro {
        +UUID id
        +string nombre
        +string descripcion
        +UUID stand_id
        +UUID zone_id
    }
    class LogroConseguido {
        +UUID id
        +UUID user_id
        +UUID achievement_id
        +Date unlocked_at
    }
    class ValoracionStand {
        +UUID id
        +UUID user_id
        +UUID stand_id
        +StarRating stars
    }
    class ValoracionEvento {
        +UUID id
        +UUID user_id
        +StarRating stars
        +string comment
    }
    class Lead {
        +UUID id
        +UUID scannerUserId
        +UUID scannedUserId
        +string tagUid
        +Date scannedAt
    }
    class RegistroAcceso {
        +UUID id
        +UUID user_id
        +UUID zone_id
        +AccessAction action
        +Date timestamp
    }
    class TramoPremio {
        +UUID id
        +int porcentaje_minimo
        +string premio
    }

    Usuario "1" --> "0..*" Evento : organiza
    Evento "1" *-- "0..*" MiembroEvento
    Usuario "1" --> "0..*" MiembroEvento : es miembro
    Evento "1" *-- "0..*" Sala
    Evento "1" *-- "0..*" Stand
    Sala "0..1" o-- "0..*" Stand : la contiene (punto en polígono)
    Usuario "0..1" --> "0..*" Stand : expositor (owner_id)
    Evento "1" *-- "0..*" TramoPremio

    Usuario "1" --> "0..1" EtiquetaNfc : pulsera activa por evento
    Stand "1" --> "0..1" EtiquetaNfc : pegatina activa
    Sala "1" --> "0..1" EtiquetaNfc : pegatina activa

    Stand "1" *-- "0..2" RetoStand : uno por tipo
    RetoStand <|-- RetoCuestionario
    RetoStand <|-- RetoMinijuego
    RetoStand "1" --> "0..*" IntentoReto
    Usuario "1" --> "0..*" IntentoReto : juega

    Usuario "1" --> "0..*" Sello
    Stand "1" --> "0..*" Sello : una por persona
    Stand "0..1" *-- "0..*" Logro
    Sala "0..1" *-- "0..*" Logro
    Logro "1" --> "0..*" LogroConseguido
    Usuario "1" --> "0..*" LogroConseguido : una vez por logro

    Usuario "1" --> "0..*" ValoracionStand
    Stand "1" --> "0..*" ValoracionStand : una por persona
    Usuario "1" --> "0..*" ValoracionEvento
    Evento "1" --> "0..*" ValoracionEvento : una por persona

    Evento "1" *-- "0..*" Lead
    Usuario "1" --> "0..*" Lead : lee (scanner)
    Usuario "1" --> "0..*" Lead : es leído (scanned)

    Sala "1" --> "0..*" RegistroAcceso
    Usuario "1" --> "0..*" RegistroAcceso : entra o sale
```

**Pie de figura:** *Figura X. Diagrama de clases del modelo del dominio: evento, miembros, salas, estands, pegatinas y pulseras, retos, sellos, logros, valoraciones, contactos, accesos y premios.*

### Cómo leerlo

- **Composición** (rombo relleno): la parte no existe sin el todo. Un estand, una sala, un miembro, un tramo de premio o un contacto siempre pertenecen a un evento (`evento_id`). Un logro pertenece a un estand **o** a una sala, nunca a los dos (`origenDeLogro`, `domain/gamification/logrosEvento.ts`).
- **Agregación** `Sala o-- Stand`: la sala de un estand no se elige; la calcula `asignarSalaDeStand` (`domain/map/standZoneAssignment.ts`) con punto en polígono.
- **Herencia** `RetoStand`: `RetoStand = RetoCuestionario | RetoMinijuego` (`domain/retos/reto.ts`) es una unión discriminada por `tipo`. Un estand tiene como mucho un reto de cada tipo (índice único `(stand_id, tipo)`).
- **EtiquetaNfc** es una sola tabla (`nfc_tags`) con tres tipos (`NfcTagType`): `USER_WRISTBAND` (pulsera, con `user_id`), `STAND_POINT` (pegatina de estand, con `stand_id`) y `ZONE_CHECKPOINT` (pegatina de sala, con `zone_id`). Solo hay una activa de cada clase por persona, estand o sala.

### Reglas que no caben en las flechas

| Entidad | Regla | Dónde |
|---|---|---|
| Evento | Fase: en preparación (`abierto_at` nulo), abierto o finalizado. Detalle en [`estados-evento.md`](estados-evento.md). | `domain/eventos/faseEvento.ts` |
| MiembroEvento | El `ADMIN` organizador **no** es miembro de su evento (`organizador_id`). El rol del evento (`STAFF`, `ATTENDEE`, `VIP`, `EXHIBITOR`) es distinto del rol global (`ADMIN`, `USER`). | `domain/auth/roles.ts` |
| Sala | Polígono de 3 a 20 vértices con coordenadas 0–100, sin solaparse con otra. Una sala VIP no tiene pegatina ni logros, y sus estands tampoco logros. | `domain/map/areaSala.ts`, `domain/map/salaVip.ts` |
| IntentoReto | Intentos por tipo (`MAX_INTENTOS_POR_TIPO`: quiz 1, juego 3). Empieza `ABANDONADO` con `en_curso = 1`. Detalle en [`estados-intento-reto.md`](estados-intento-reto.md). | `domain/retos/intentos.ts` |
| Sello | Uno por persona y estand. Si el estand tiene un reto sin superar, no se sella. | `domain/gamification/stamp.ts`, `domain/nfc/stampScan.ts` |
| LogroConseguido | Una vez por persona y logro (`INSERT OR IGNORE`). Sin XP. | `domain/gamification/logrosConseguidos.ts` |
| ValoracionStand / ValoracionEvento | Inmutables: una por persona y estand o evento. | `domain/gamification/rating.ts`, `eventRating.ts` |
| Lead | Se crea al leer la pulsera de otro miembro; no se duplica en el evento. Los datos de contacto llegan al sincronizar. | `domain/b2b/leadScan.ts` |
| RegistroAcceso | `ENTRY`/`EXIT` alternos por persona y sala. | `domain/b2b/accessLog.ts` |
| TramoPremio | Porcentaje 0–100 sin repetir. La entrega (`prize_deliveries`) solo existe en el servidor. | `domain/gamification/premios.ts` |

## Figura 2. Puertos y adaptadores

La arquitectura es hexagonal: el dominio define los **puertos** (interfaces) y no importa nada de React Native, Expo ni Supabase. Los **adaptadores** los implementan con SQLite (`src/database/`), Supabase (`src/sync/`) o el hardware NFC (`src/nfc/`). Se muestran los puertos principales; cada módulo de sincronización (`syncPulseras`, `syncLeads`, `syncAccesos`, `syncEtiquetasEstand`) tiene además su par de puertos local y remoto con la misma forma.

```mermaid
---
config:
  layout: elk
---
classDiagram
    direction LR

    class NfcReader {
        <<interface>>
        +kind NfcReaderKind
        +getAvailability() NfcAvailability
        +readTag() NfcTagRead
        +writeWristband(prepare) WristbandWriteResult
        +cancel()
        +openSettings()
    }
    class MapRepositoryPort {
        <<interface>>
        +getStands(eventId) Stand[]
        +getZones(eventId) Zone[]
        +getAccessLogs() AccessLog[]
        +getLastSyncedAt() string
    }
    class MapSyncRepositoryPort {
        <<interface>>
        +getPendingStands(eventId) Stand[]
        +markStandSynced(stand)
        +applyRemoteSnapshot(snapshot, syncedAt)
    }
    class MapRemoteDataSource {
        <<interface>>
        +fetchSnapshot() RemoteMapSnapshot
        +upsertStands(stands)
        +upsertZones(zones)
    }
    class GamificationRepositoryPort {
        <<interface>>
        +withTransaction(operation)
        +getStamp(userId, standId) PassportStamp
        +insertStamp(stamp)
        +insertRating(rating)
        +listAchievements(userId, eventoId)
    }
    class RatingsRemotePort {
        <<interface>>
        +uploadUserStamps(rows) UploadResult
        +uploadStandRatings(rows) UploadResult
        +uploadRetoIntentos(rows) UploadResult
        +downloadUserStamps(userId, eventoId)
    }
    class NfcTagRepositoryPort {
        <<interface>>
        +findByUid(uid) NfcTagRow
    }
    class PulseraRepositoryPort {
        <<interface>>
        +buscarEtiquetaActiva(eventoId, uid)
        +pulseraActiva(userId, eventoId)
        +guardarVinculacion(nueva, ahora)
    }
    class LeadCapturePort {
        <<interface>>
        +existeContacto(eventoId, scannerUserId, scannedUserId)
        +guardarLeadNuevo(lead)
    }
    class StampWriterPort {
        <<interface>>
        +stampStand(input) StampStandResult
        +visitarSala(input)
    }
    class RetoLookupPort {
        <<interface>>
        +getRetosDeStand(standId)
        +getIntentosDelStand(userId, standId)
    }
    class MembresiaRemotePort {
        <<interface>>
        +unirse(codigo) ResultadoUnion
        +abrirEvento(eventoId)
        +abandonar()
        +finalizarEvento(eventoId)
    }
    class AuthRemotePort {
        <<interface>>
        +iniciarSesion(email, password)
        +registrarse(datos)
    }

    class NfcManagerReader
    class SimulatedNfcReader
    class AutoNfcReader
    class MapRepository
    class SupabaseMapDataSource
    class GamificationRepository
    class supabaseRatingsRemote
    class NfcTagRepository
    class PulseraRepository
    class LeadRepository
    class StampRepository
    class RetoRepository
    class SupabaseMembresia
    class SupabaseAuth

    MapRepositoryPort <|-- MapSyncRepositoryPort

    NfcReader <|.. NfcManagerReader : react-native-nfc-manager
    NfcReader <|.. SimulatedNfcReader : solo en desarrollo (Expo Go, web, emulador)
    NfcReader <|.. AutoNfcReader
    AutoNfcReader o-- NfcManagerReader
    AutoNfcReader o-- SimulatedNfcReader

    MapSyncRepositoryPort <|.. MapRepository : SQLite
    MapRemoteDataSource <|.. SupabaseMapDataSource : Supabase
    GamificationRepositoryPort <|.. GamificationRepository : SQLite
    RatingsRemotePort <|.. supabaseRatingsRemote : Supabase
    NfcTagRepositoryPort <|.. NfcTagRepository : SQLite
    PulseraRepositoryPort <|.. PulseraRepository : SQLite
    LeadCapturePort <|.. LeadRepository : SQLite
    StampWriterPort <|.. StampRepository : SQLite
    RetoLookupPort <|.. RetoRepository : SQLite
    MembresiaRemotePort <|.. SupabaseMembresia : RPC
    AuthRemotePort <|.. SupabaseAuth : Supabase Auth
```

**Pie de figura:** *Figura X. Diagrama de clases de la arquitectura hexagonal: puertos definidos en el dominio y adaptadores de SQLite, Supabase y NFC que los implementan.*

### Cómo leerlo

- Las flechas de realización (`<|..`) van del adaptador a la interfaz que implementa. La etiqueta dice la tecnología.
- `StampRepository` y `RetoRepository` no escriben `implements`, y `supabaseRatingsRemote` es un objeto, no una clase: cumplen `StampWriterPort`, `RetoLookupPort` y `RatingsRemotePort` por tipado estructural de TypeScript, y así se inyectan en `processStampScan` (`hooks/useStampScanner.ts`) y en `syncGamification`. `RatingsRemotePort` es la parte de `GamificationRemotePort` que usa hoy `syncGamification`.
- `AutoNfcReader` (`createAutoNfcReader`) elige en tiempo de ejecución: el lector real si el móvil tiene NFC y, solo en desarrollo, el simulado si no. Las pantallas no saben cuál usan (`useNfcReader()`).
- Los métodos mostrados son un resumen. Las firmas completas están en `domain/nfc/nfcReader.ts`, `domain/map/getMapSnapshot.ts`, `domain/map/syncMapAndOccupancy.ts`, `domain/gamification/ports.ts`, `domain/nfc/scanTag.ts`, `domain/nfc/vincularPulsera.ts`, `domain/b2b/leadScan.ts`, `domain/nfc/stampScan.ts`, `domain/eventos/membresia.ts` y `domain/auth/authTypes.ts`.
