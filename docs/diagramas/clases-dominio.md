# Clases del dominio

Diagramas de clases del dominio de Your Way (TASK-68). Van en el **Anexo II** de la memoria. Son dos figuras:

1. **Modelo del dominio**: las entidades del evento y sus relaciones. Está dibujado en UML con Visual Paradigm Online y exportado a [`clases-dominio.png`](clases-dominio.png) (escala 200 %, borde 80 para que la marca de agua del plan gratuito no tape nada). No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.
2. **Puertos y adaptadores**: las interfaces que define `src/domain/` y las clases de `src/database/`, `src/sync/` y `src/nfc/` que las implementan. Sigue en Mermaid; la imagen exportada es [`clases-puertos.png`](clases-puertos.png).

## Figura 1. Modelo del dominio

![Diagrama de clases del modelo del dominio](clases-dominio.png)

**Pie de figura:** *Figura X. Diagrama de clases del modelo del dominio: evento, miembros, salas, estands, pegatinas y pulseras, retos, sellos, logros, valoraciones, contactos, accesos y premios.*

### Cómo leerlo

- **Clases**: nombre arriba y atributos debajo, con la notación UML `+ nombre : Tipo [multiplicidad]`. `[0..1]` indica que el atributo puede faltar (en el código, `null` u opcional). `{1..5}` restringe el valor. No se dibuja el compartimento de operaciones porque es un modelo del dominio, no de diseño.
- **Atributos que no se muestran**:
  - Las claves ajenas (`user_id`, `stand_id`, `zone_id`, `owner_id`, `reto_id`, `achievement_id`, `evento_id`…): las representa la asociación. Si se dejaran, la misma relación aparecería dos veces.
  - `created_at`, `updated_at` y `deleted_at`, que llevan casi todas las tablas.
  - El estado de sincronización, que se explica en [`estados-sincronizacion.md`](estados-sincronizacion.md).
- **Asociaciones** (línea continua): llevan la multiplicidad en los dos extremos y, en medio, el nombre o el rol (p. ej. «lector» y «leído» en las dos asociaciones de Usuario con Lead). No llevan flecha de navegabilidad: el modelo no decide desde qué lado se recorren.
- **Restricciones entre llaves** sobre las asociaciones: `{una activa}`, `{una activa por evento}`, `{uno por persona}`, `{una por persona}`. Por ejemplo, un usuario puede tener varias pulseras a lo largo del tiempo (multiplicidad `0..*`, porque se guardan las liberadas), pero solo una activa por evento.
- **Composición** (rombo relleno en el lado del todo): la parte no existe sin el todo. Un estand, una sala, un miembro, un tramo de premio o un contacto siempre pertenecen a un evento. Un estand tiene `0..2` retos, como mucho uno de cada tipo (índice único `(stand_id, tipo)`).
- **Agregación** `Sala ◇— Stand` (rombo hueco): la sala de un estand no se elige. La calcula `asignarSalaDeStand` (`domain/map/standZoneAssignment.ts`) con punto en polígono, y el estand puede quedar fuera de toda sala (`0..1`).
- **Restricción `{xor}`** (nota unida a Logro): un logro pertenece a un estand **o** a una sala, nunca a los dos ni a ninguno (`origenDeLogro`, `domain/gamification/logrosEvento.ts`). Por eso las dos composiciones hacia Logro tienen `0..1` en el lado del todo.
- **Generalización** (triángulo hueco): `RetoCuestionario` y `RetoMinijuego` heredan de `RetoStand`, una clase abstracta (en cursiva y con `{abstract}`). En el código es la unión discriminada por `tipo` `RetoStand = RetoCuestionario | RetoMinijuego` (`domain/retos/reto.ts`).
- **Enumeraciones** (`«enumeration»`, en la fila de abajo): no llevan líneas a propósito. Se relacionan con las clases porque son el tipo de uno de sus atributos, y en UML eso ya es la relación; igual que no se dibuja una flecha hacia `String` o `Date`. Tampoco son asociaciones, porque un literal de enumeración es un valor, no un objeto enlazado. Se podrían dibujar como dependencias (flecha discontinua), pero cruzarían todo el diagrama sin aportar nada. Quién usa cada una:

  | Enumeración | Valores | La usa | Dónde |
  |---|---|---|---|
  | `RolGlobal` | `ADMIN`, `USER` | `Usuario.role` | `domain/auth/authTypes.ts` |
  | `RolEvento` | `STAFF`, `ATTENDEE`, `VIP`, `EXHIBITOR` | `MiembroEvento.rol`, `Sala.required_role` | `domain/map/mapTypes.ts` (`UserRole`) |
  | `NfcTagType` | `USER_WRISTBAND`, `STAND_POINT`, `ZONE_CHECKPOINT` | `EtiquetaNfc.type` | `domain/nfc/nfcTag.ts` |
  | `TipoReto` | `CUESTIONARIO`, `MINIJUEGO` | `RetoStand.tipo` | `domain/retos/reto.ts` |
  | `ResultadoIntento` | `SUPERADO`, `FALLADO`, `ABANDONADO` | `IntentoReto.resultado` | `domain/retos/reto.ts` |
  | `AccessAction` | `ENTRY`, `EXIT` | `RegistroAcceso.action` | `domain/map/mapTypes.ts` |

- **EtiquetaNfc** es una sola tabla (`nfc_tags`) con tres tipos (`NfcTagType`): `USER_WRISTBAND` (pulsera, asociada a un Usuario), `STAND_POINT` (pegatina de estand) y `ZONE_CHECKPOINT` (pegatina de sala). Cada etiqueta usa solo una de sus tres asociaciones, según su tipo.

### Decisiones de modelado

- **Clases intermedias en lugar de clases asociación.** `MiembroEvento`, `Sello`, `ValoracionStand`, `ValoracionEvento`, `LogroConseguido`, `IntentoReto` y `RegistroAcceso` podrían dibujarse como clases asociación entre Usuario y la otra clase. Se dejan como clases normales con dos asociaciones porque casi todas tienen su propio `id` y su tabla, y así se leen igual que el esquema.
- **Atributos con nombres del código**, mezclando `snake_case` (columnas de la base de datos) y `camelCase` (tipos de `src/domain/`), para poder buscarlos tal cual.
- **Maquetación**: Usuario a la izquierda; en el centro, las clases que lo unen con el evento; a la derecha, Evento, Sala, Stand y Logro; en la cuarta columna, los retos. Quedan dos cruces que no se pueden evitar sin desordenar el resto: la composición Sala–Logro corta la de Evento–Stand y la de Stand–RetoStand.
- **`en_curso`** de IntentoReto solo existe en SQLite (no se sube): se muestra porque forma parte del ciclo de vida del intento.

### Reglas que no caben en las flechas

| Entidad | Regla | Dónde |
|---|---|---|
| Evento | Fase: en preparación (`abierto_at` nulo), abierto o finalizado. Detalle en [`estados-evento.md`](estados-evento.md). | `domain/eventos/faseEvento.ts` |
| MiembroEvento | El `ADMIN` organizador **no** es miembro de su evento (asociación «organiza», `organizador_id`). El rol del evento (`RolEvento`) es distinto del rol global (`RolGlobal`). | `domain/auth/roles.ts` |
| Sala | Polígono de 3 a 20 vértices con coordenadas 0–100, sin solaparse con otra. Una sala VIP no tiene pegatina ni logros, y sus estands tampoco logros. | `domain/map/areaSala.ts`, `domain/map/salaVip.ts` |
| RetoCuestionario | De 1 a 10 preguntas con 2 a 4 opciones. | `domain/retos/reto.ts` |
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
