# Clases del dominio

Diagramas de clases del dominio de Your Way (TASK-68). Van en el **Anexo II** de la memoria. Son dos figuras:

1. **Modelo del dominio**: las entidades del evento y sus relaciones. Está dibujado en UML con Visual Paradigm Online y exportado a [`clases-dominio.png`](clases-dominio.png) (escala 200 %, borde 80 para que la marca de agua del plan gratuito no tape nada). No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.
2. **Puertos y adaptadores**: las interfaces que define `src/domain/` y las clases de `src/database/`, `src/sync/` y `src/nfc/` que las implementan. También está dibujado en UML con Visual Paradigm Online, exportado a [`clases-puertos.png`](clases-puertos.png) con la misma escala y el mismo borde, y tampoco está guardado en un workspace.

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

La arquitectura es hexagonal. El dominio define los **puertos** (interfaces) y no importa nada de React Native, Expo ni Supabase. Los **adaptadores** los implementan con SQLite (`src/database/`), con Supabase (`src/sync/`) o con el hardware NFC (`src/nfc/`).

![Diagrama de clases de puertos y adaptadores](clases-puertos.png)

**Pie de figura:** *Figura X. Diagrama de clases de la arquitectura hexagonal: puertos definidos en el dominio y adaptadores de NFC, SQLite y Supabase que los implementan.*

### La idea en pocas palabras

Se puede pensar en **enchufes y aparatos**:

- **A la izquierda (`domain`) están los enchufes, es decir, los puertos.** Cada uno dice *qué* necesita la lógica de la app, pero no *cómo* se hace. Por ejemplo, `StampWriterPort` dice «necesito alguien que sepa sellar un estand» y no sabe nada de SQLite ni de Supabase.
- **A la derecha (`nfc`, `database`, `sync`) están los aparatos, es decir, los adaptadores.** Son el código que lo hace de verdad. Por ejemplo, `StampRepository` sella guardando una fila en SQLite.
- **La flecha discontinua con triángulo hueco** se lee «este aparato encaja en este enchufe»: `StampRepository - - -▷ StampWriterPort`.

Así el dominio no depende de ninguna tecnología. Los tests lo ejecutan con Node y le enchufan adaptadores falsos. Además, se puede cambiar un adaptador sin tocar la lógica. El ejemplo más claro es el NFC. Las pantallas piden a `NfcReader` que lea una etiqueta y no saben si lo hace `NfcManagerReader` (el lector real del móvil) o `SimulatedNfcReader` (el simulado de Expo Go o del emulador). `AutoNfcReader` elige uno de los dos en tiempo de ejecución.

| Línea | Significa | Ejemplo |
|---|---|---|
| Discontinua con triángulo hueco | «implementa» (aparato → enchufe) | `MapRepository` implementa `MapSyncRepositoryPort` |
| Continua con triángulo hueco | «amplía» (el `extends` de TypeScript) | `MapSyncRepositoryPort` amplía `MapRepositoryPort` con la sincronización |
| Continua con rombo hueco | «usa a otro por dentro» | `AutoNfcReader` lleva dentro los otros dos lectores |
| Discontinua hacia la caja amarilla | nota aclaratoria | «Solo en desarrollo» |

Cada caja `«interface»` tiene tres partes: el nombre, los atributos (casi siempre vacíos) y las operaciones. Por ejemplo, `+stampStand(input) : StampStandResult` es una operación pública que recibe `input` y devuelve un `StampStandResult`.

### Cómo leerlo

- **Paquetes** (carpeta con pestaña): `domain` contiene los puertos. `nfc`, `database (SQLite)` y `sync (Supabase)` contienen los adaptadores. La tecnología del adaptador la indica el paquete, no la flecha. Los puertos están en el mismo orden que sus paquetes, así que ninguna línea se cruza.
- **Interfaces** (`«interface»`): tienen tres compartimentos (nombre, atributos y operaciones). El de atributos queda vacío salvo en `NfcReader` (`+kind : NfcReaderKind {readOnly}`). Las operaciones usan la notación UML `+operación(parámetros) : TipoDevuelto`. Los tipos de los parámetros se omiten para que quepan.
- **«…»** al final de las operaciones indica que la interfaz tiene más de las que se muestran. Por ejemplo, `MapSyncRepositoryPort` también tiene los pendientes de retos, logros y tramos de premio, y `GamificationRepositoryPort` las valoraciones, los recuentos y la configuración.
- **Adaptadores**: solo se dibuja el compartimento del nombre, porque sus operaciones son las de la interfaz. La excepción es `AutoNfcReader`, que tiene dos operaciones propias.
- **Realización** (línea discontinua con triángulo hueco): va del adaptador a la interfaz que implementa. `NfcTagRepository` implementa dos interfaces.
- **Generalización entre interfaces** (línea continua con triángulo hueco): corresponde a `extends` en TypeScript. `MapSyncRepositoryPort` amplía `MapRepositoryPort`, `GamificationRepositoryPort` amplía `LogrosConseguidosPort` y `NfcTagRepositoryPort` amplía `NfcTagLookupPort`. Las operaciones heredadas no se repiten en la interfaz hija.
- **Agregación** `AutoNfcReader ◇— NfcManagerReader / SimulatedNfcReader`: el lector automático recibe los dos lectores al crearse (`createAutoNfcReader({ real, simulated, allowSimulation })`) y les delega cada llamada. Es agregación y no composición porque los crea `NfcReaderProvider`, no `AutoNfcReader`.
- **Nota** unida a `SimulatedNfcReader`: el lector simulado solo se usa en desarrollo (`__DEV__`), cuando no hay hardware NFC (Expo Go, web, emulador).

### Decisiones de modelado

- **Solo se muestran los puertos principales.** Cada módulo de sincronización (`syncPulseras`, `syncLeads`, `syncAccesos`, `syncEtiquetasEstand`) tiene además su propio par de puertos local y remoto con la misma forma. Algunos repositorios implementan esos puertos además del que se ve (p. ej. `LeadRepository` también implementa `LeadSyncLocalPort` y `PulseraRepository` también `PulseraSyncLocalPort` y `PulseraBajadaLocalPort`).
- **Los adaptadores NFC se dibujan como clases**, aunque en el código son funciones fábrica que devuelven un objeto (`createNfcManagerReader`, `createSimulatedNfcReader`, `createAutoNfcReader`). En el código, `AutoNfcReader` es una interfaz que amplía `NfcReader`. Aquí se dibuja la clase que la implementa.
- **`supabaseRatingsRemote` lleva el estereotipo «objeto»**: es un objeto literal tipado como `RatingsRemotePort` (`sync/supabaseGamificationRemote.ts`) y no una clase. `RatingsRemotePort` es un `Pick` de `GamificationRemotePort` con la parte que usa hoy `syncGamification`.
- **Tipado estructural**: `StampRepository` y `RetoRepository` no escriben `implements`. Cumplen `StampWriterPort` y `RetoLookupPort` por el tipado estructural de TypeScript y así se inyectan en `processStampScan` (`hooks/useStampScanner.ts`). La realización se dibuja igual, porque en UML lo que importa es que cumplen el contrato.
- **Cambios respecto a la versión Mermaid**:
  - La tecnología («SQLite», «Supabase», «RPC», «react-native-nfc-manager») pasa de las etiquetas de las flechas a los paquetes.
  - «Solo en desarrollo» pasa a ser una nota UML.
  - Se añaden `NfcTagLookupPort` (de él viene `findByUid`), `NfcTagEventLookupPort` (lo usa el escáner de sellos) y `LogrosConseguidosPort`.
  - Las operaciones se ponen al día con el código (p. ej. `previewStamp`, `nombreConocido`, `listarMiembros`, `cambiarRol`, `cerrarSesion`, `leerPerfil`).

### Dónde está cada elemento

| Puerto | Definido en | Adaptador | Fichero del adaptador |
|---|---|---|---|
| `NfcReader` | `domain/nfc/nfcReader.ts` | `NfcManagerReader`, `SimulatedNfcReader`, `AutoNfcReader` | `nfc/NfcManagerReader.ts`, `nfc/SimulatedNfcReader.ts`, `nfc/AutoNfcReader.ts` |
| `MapRepositoryPort` ← `MapSyncRepositoryPort` | `domain/map/getMapSnapshot.ts`, `domain/map/syncMapAndOccupancy.ts` | `MapRepository` | `database/MapRepository.ts` |
| `LogrosConseguidosPort` ← `GamificationRepositoryPort` | `domain/gamification/logrosConseguidos.ts`, `domain/gamification/ports.ts` | `GamificationRepository` | `database/GamificationRepository.ts` |
| `NfcTagLookupPort` ← `NfcTagRepositoryPort`, `NfcTagEventLookupPort` | `domain/nfc/nfcTag.ts`, `domain/nfc/scanTag.ts` | `NfcTagRepository` | `database/NfcTagRepository.ts` |
| `PulseraRepositoryPort` | `domain/nfc/vincularPulsera.ts` | `PulseraRepository` | `database/PulseraRepository.ts` |
| `LeadCapturePort` | `domain/b2b/leadScan.ts` | `LeadRepository` | `database/LeadRepository.ts` |
| `StampWriterPort`, `RetoLookupPort` | `domain/nfc/stampScan.ts` | `StampRepository`, `RetoRepository` | `database/StampRepository.ts`, `database/RetoRepository.ts` |
| `MapRemoteDataSource` | `domain/map/syncMapAndOccupancy.ts` | `SupabaseMapDataSource` | `sync/supabaseMapDataSource.ts` |
| `RatingsRemotePort` | `domain/gamification/ports.ts` | `supabaseRatingsRemote` | `sync/supabaseGamificationRemote.ts` |
| `MembresiaRemotePort` | `domain/eventos/membresia.ts` | `SupabaseMembresia` (RPC) | `sync/supabaseMembresia.ts` |
| `AuthRemotePort` | `domain/auth/authTypes.ts` | `SupabaseAuth` (Supabase Auth) | `sync/supabaseAuth.ts` |
