# Spec 12: Salas, Stands y Premios del Pasaporte

**Tarea:** TASK-38 (#56) — Spec 12 - Requisitos de Salas, Stands y Premios del Pasaporte
**Owner:** @Joselu
**Rama:** `Joselu`
**Prioridad:** Alta · 2 puntos
**Estado:** ✅ Implementada (TASK-39 a TASK-44); pendiente de validar en dispositivo con NFC real
**Depende de:** Spec 03 (mapa y aforo por zona), Spec 04 (gamificación), Spec 09b (roles en `evento_miembros` y unión por código) y Spec 11 (plano del evento y coordenadas 0–100)
**Desbloquea:** TASK-39 (#57), TASK-40 (#58), TASK-41 (#59), TASK-42 (#60), TASK-43 (#61), TASK-44 (#62)
**Fecha:** 2026-12-02
**Objetivo:** Que el `STAFF` del evento prepare el mapa con salas (áreas) y stands con logros antes de abrir el evento, y que cada asistente vea su porcentaje completado y reciba a la salida un único premio según los tramos configurados.

> **Coordenadas:** se mantienen `map_x` y `map_y` normalizadas en `[0, 100]` (Spec 03 y Spec 11). No se introducen `pos_x` ni `pos_y`.

## 1. Descripción Funcional

Un evento tiene dos fases antes de terminar: **en preparación** y **abierto**. El evento nace en preparación (`eventos.abierto_at = NULL`). Mientras se prepara, solo se puede unir el `STAFF`, con `codigo_staff`; el código de asistentes se rechaza. El `ADMIN` organizador lo abre con conexión (RPC `abrir_evento`), y desde ese momento se aceptan los dos códigos. La apertura es irreversible.

Una **sala** es un área del mapa para charlas: un polígono de 3 a 20 vértices (un rectángulo es un polígono de 4) con nombre y aforo. Es una fila de `zones`. Su aforo cuenta las personas que hay dentro según `access_logs` (`ENTRY` +1, `EXIT` −1), igual que en la Spec 03. Las salas del mismo evento no se pueden solapar.

Un **stand** es un juego o actividad, dibujado como un círculo en el mapa. Puede estar dentro de una sala o fuera de todas. Su sala (`stands.zone_id`) no la elige nadie: la calcula el dominio a partir de la posición del stand. Un punto en el borde cuenta como dentro.

Las salas no dan bonificaciones. Se eliminan el ×2 de XP por zona en verde, el ×3 combinado con el ×1.5 de la ruleta, el logro `SECTOR_EXPLORER` y la notificación «Misión Relámpago» de la Spec 04.

Cada stand y cada sala pueden tener **logros** configurables (cero o más), con nombre y descripción, visibles para todos antes de conseguirlos. Un logro de stand se consigue al obtener el sello del stand. Un logro de sala se consigue al registrar un `ENTRY` válido en esa sala. Cada logro se da una sola vez por persona. Estos logros no dan XP.

El **progreso** del pasaporte es el porcentaje de stands activos del evento que el asistente ha sellado, incluidos los que están dentro de salas. La asistencia a salas no cuenta. A la **salida**, el `STAFF` escanea la pulsera y ve el nombre, el porcentaje y el premio que corresponde: el del tramo más alto alcanzado. Lo entrega con una RPC que impide entregar dos premios a la misma persona en el mismo evento.

**Permisos sobre el mapa:**

| Acción | En preparación | Abierto |
| --- | --- | --- |
| Crear y editar salas, stands y logros | `STAFF` del evento y `ADMIN` organizador | Igual |
| Borrar un stand o una sala | Su creador (`STAFF`) o el `ADMIN` organizador | Nadie |
| Configurar tramos de premio | `STAFF` del evento y `ADMIN` organizador | Igual |
| Entregar un premio | — (no hay asistentes) | `STAFF` del evento y `ADMIN` organizador |

## 2. Alcance

**Incluido:**

- Fase de preparación del evento: `eventos.abierto_at`, RPC `abrir_evento` y rechazo del código de asistentes en `unirse_a_evento`.
- Área poligonal de las salas sobre `zones` (`area_json`) y su dibujo y edición en el mapa.
- Validación del área: vértices en `[0, 100]`, 3–20 puntos, sin autointersecciones y sin solaparse con otras salas del evento.
- Cálculo de `stands.zone_id` (punto en polígono, con el borde como dentro) al guardar un stand y al guardar una sala.
- Autor de stands y salas (`creado_por`) y borrado lógico por RPC con conexión, solo en preparación.
- Logros configurables por stand o sala (`event_achievements`) y su entrega al sellar o al entrar.
- Eliminación del ×2 por zona, del ×3, de `SECTOR_EXPLORER` y de la «Misión Relámpago», y actualización de la Spec 04.
- Porcentaje del pasaporte y siguiente tramo de premio.
- Tramos de premio (`prize_tiers`), entregas (`prize_deliveries`) y pantalla de escaneo de salida.
- RLS de todo lo anterior con `puede_gestionar_evento`.
- Datos demo con áreas, logros y tramos en `demoSeedData.ts` y `supabase/seed.sql`.

**Fuera de alcance:**

- Retos de los stands (cuestionarios y minijuegos): Spec 13. Aquí la «actividad completada» de un stand es su sello.
- Volver a poner en preparación un evento abierto.
- Borrar con el evento abierto (ni siquiera el `ADMIN`).
- XP de los logros configurables.
- Registrar la salida del recinto en `access_logs` o en otra tabla.
- Premios acumulativos (más de un premio por persona).
- Salas anidadas o solapadas.
- Cambios en las insignias fijas `EARLY_BIRD`, `EXPERT_CRITIC` y `SPEEDRUNNER` y en la ruleta (salvo quitar el ×3).

## 3. Modelo de Datos

**Supabase (migraciones correlativas en `supabase/migrations/`, reflejadas en `schema.sql`; TASK-39 añade `0010_task39_preparacion_y_areas.sql`):**

```sql
-- Fase de preparación. NULL = en preparación. Los eventos existentes se migran como abiertos.
ALTER TABLE eventos ADD COLUMN abierto_at TIMESTAMPTZ;
UPDATE eventos SET abierto_at = created_at WHERE abierto_at IS NULL;

-- Área de la sala: [{"x":10,"y":20}, ...] en [0, 100]. map_x/map_y pasan a ser el centroide.
ALTER TABLE zones ADD COLUMN area_json JSONB
  CHECK (area_json IS NULL OR (jsonb_typeof(area_json) = 'array'
         AND jsonb_array_length(area_json) BETWEEN 3 AND 20));
ALTER TABLE zones  ADD COLUMN creado_por UUID REFERENCES users(id) DEFAULT auth.uid();
ALTER TABLE stands ADD COLUMN creado_por UUID REFERENCES users(id) DEFAULT auth.uid();
-- Filas existentes: creado_por = NULL → solo las borra el ADMIN organizador.

-- Logros configurables: de un stand o de una sala, nunca de los dos.
CREATE TABLE event_achievements (
  id          UUID PRIMARY KEY,
  evento_id   UUID NOT NULL REFERENCES eventos(id) ON DELETE CASCADE,
  stand_id    UUID REFERENCES stands(id),
  zone_id     UUID REFERENCES zones(id),
  nombre      VARCHAR(60) NOT NULL CHECK (length(trim(nombre)) > 0),
  descripcion VARCHAR(200),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),   -- trigger set_updated_at
  deleted_at  TIMESTAMPTZ,
  CONSTRAINT event_achievements_un_origen CHECK ((stand_id IS NULL) <> (zone_id IS NULL))
);

-- user_achievements admite los dos tipos: insignia fija (code) o logro configurable (achievement_id).
ALTER TABLE user_achievements ALTER COLUMN code DROP NOT NULL;
ALTER TABLE user_achievements ADD COLUMN achievement_id UUID REFERENCES event_achievements(id);
ALTER TABLE user_achievements ADD CONSTRAINT user_achievements_un_tipo
  CHECK ((code IS NULL) <> (achievement_id IS NULL));
CREATE UNIQUE INDEX user_achievements_user_achievement_key
  ON user_achievements (user_id, achievement_id) WHERE achievement_id IS NOT NULL;
-- El CHECK de code conserva 'SECTOR_EXPLORER' para las filas históricas; el cliente deja de generarlo.

-- Tramos de premio. Se entrega solo el tramo más alto alcanzado.
CREATE TABLE prize_tiers (
  id                UUID PRIMARY KEY,
  evento_id         UUID NOT NULL REFERENCES eventos(id) ON DELETE CASCADE,
  porcentaje_minimo SMALLINT NOT NULL CHECK (porcentaje_minimo BETWEEN 0 AND 100),
  premio            VARCHAR(100) NOT NULL CHECK (length(trim(premio)) > 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at        TIMESTAMPTZ
);
CREATE UNIQUE INDEX prize_tiers_evento_porcentaje_key
  ON prize_tiers (evento_id, porcentaje_minimo) WHERE deleted_at IS NULL;

-- Entregas: una por persona y evento. Solo las escribe la RPC entregar_premio.
CREATE TABLE prize_deliveries (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  evento_id      UUID NOT NULL REFERENCES eventos(id),
  user_id        UUID NOT NULL REFERENCES users(id),
  prize_tier_id  UUID NOT NULL REFERENCES prize_tiers(id),
  premio         VARCHAR(100) NOT NULL,   -- copia del texto en el momento de la entrega
  porcentaje     SMALLINT NOT NULL,
  entregado_por  UUID NOT NULL REFERENCES users(id),
  entregado_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT prize_deliveries_evento_user_key UNIQUE (evento_id, user_id)
);
```

**Funciones y triggers (todas `SECURITY DEFINER`, `search_path = public`):**

- `abrir_evento(p_evento_id uuid) → jsonb`: solo `es_organizador`. Fija `abierto_at = now()` si es `NULL`. Resultados: `abierto`, `ya_abierto`, `finalizado`, `no_autorizado`.
- `unirse_a_evento(p_codigo text)`: si el código es el de asistentes y `abierto_at IS NULL`, devuelve `{ "resultado": "en_preparacion" }` antes de comprobar el aforo. `codigo_staff` funciona en las dos fases.
- `borrar_stand(p_stand_id uuid) → jsonb` y `borrar_sala(p_zone_id uuid) → jsonb`: solo si el evento está en preparación y `es_organizador(evento_id)` o `creado_por = auth.uid()` con `puede_gestionar_evento(evento_id)`. Fijan `deleted_at` en la fila y en sus `event_achievements`. `borrar_sala` pone además `zone_id = NULL` en sus stands. Resultados: `borrado`, `evento_abierto`, `no_autorizado`, `no_existe`.
- `proteger_borrado_mapa()`: trigger `BEFORE UPDATE` en `stands` y `zones` que rechaza el cambio de `deleted_at` o de `creado_por` fuera de esas RPC (comprueba `current_setting('yourway.borrado_rpc', true)`). Una policy no puede comparar la fila antigua con la nueva.
- `consultar_premio(p_evento_id uuid, p_user_id uuid) → jsonb`: solo `puede_gestionar_evento`. Lo mismo que calcula `entregar_premio`, sin entregar: `consulta` (con `sellados`, `total`, `porcentaje`, `premio` o `null` y la `entrega` previa o `null`), `no_es_miembro`, `no_autorizado`. La usa la pantalla de salida antes de «Entregar premio»: el móvil del `STAFF` no tiene los sellos de los asistentes, así que el porcentaje que ve siempre es el del servidor.
- `entregar_premio(p_evento_id uuid, p_user_id uuid) → jsonb`: solo `puede_gestionar_evento`. Calcula el porcentaje en el servidor con `user_stamps` y `stands` activos, elige el tramo más alto con `porcentaje_minimo <= porcentaje` e inserta en `prize_deliveries` con `ON CONFLICT (evento_id, user_id) DO NOTHING`. Resultados: `entregado` (con `premio` y `porcentaje`), `ya_entregado` (con el premio entregado y cuándo), `sin_premio`, `no_es_miembro`, `no_autorizado`.

**Policies:**

- `zones` y `stands`: se mantienen SELECT, INSERT y UPDATE de la Spec 09b (`puede_gestionar_evento`). El borrado va por RPC.
- `event_achievements` y `prize_tiers`: SELECT con `es_organizador(evento_id) OR es_miembro(evento_id)`; INSERT y UPDATE con `puede_gestionar_evento(evento_id)`; sin DELETE.
- `prize_deliveries`: SELECT para `puede_gestionar_evento(evento_id)` o `user_id = auth.uid()`; sin INSERT, UPDATE ni DELETE desde el cliente.
- `user_achievements`: se mantienen las de la Spec 04 (SELECT e INSERT).

**SQLite (nueva migración al final de `MIGRATIONS` en `initializeDatabase.ts`):**

- `eventos`: `abierto_at TEXT` (solo se baja, como `finalizado_at`).
- `zones`: `area_json TEXT`, `creado_por TEXT`, `updated_at TEXT`, `deleted_at TEXT`.
- `stands`: `creado_por TEXT`, `deleted_at TEXT`.
- `event_achievements` y `prize_tiers`: mismas columnas que en remoto, más `sync_status TEXT NOT NULL DEFAULT 'SYNCED' CHECK (sync_status IN ('PENDING','SYNCED'))`.
- `user_achievements`: `code` admite `NULL`, nueva columna `achievement_id TEXT` y el índice único parcial `(user_id, achievement_id)`. La tabla se recrea copiando los datos (SQLite no permite `ALTER COLUMN`).
- `prize_deliveries` no se guarda en local: la entrega siempre requiere conexión.
- `prize_tiers` local no tiene índice único por porcentaje (en remoto sí): un tramo bajado no debe chocar con uno local aún pendiente. El editor impide repetirlos y la subida envía primero los quitados; cambiar el porcentaje de un tramo lo sustituye por uno nuevo. Si el servidor rechaza un tramo por repetir el porcentaje de otro activo (`23505`, creado desde otro móvil), queda `PENDING` y no bloquea la sincronización del mapa.

**Dominio (sin React Native):**

```ts
// src/domain/map/mapTypes.ts
type PuntoMapa = { x: number; y: number };          // [0, 100]
interface Zone { /* … */ area: PuntoMapa[] | null; creado_por: UUID | null; deleted_at: string | null }
interface Stand { /* … */ creado_por: UUID | null; deleted_at: string | null }

// src/domain/gamification/types.ts
type AchievementCode = 'EARLY_BIRD' | 'EXPERT_CRITIC' | 'SPEEDRUNNER';  // sin SECTOR_EXPLORER
interface EventAchievement { id: UUID; evento_id: UUID; stand_id: UUID | null; zone_id: UUID | null;
  nombre: string; descripcion: string | null }
interface PrizeTier { id: UUID; evento_id: UUID; porcentaje_minimo: number; premio: string }
interface ProgresoPasaporte { sellados: number; total: number; porcentaje: number;
  tramoActual: PrizeTier | null; siguienteTramo: PrizeTier | null }
```

**Reglas de cálculo:**

- `porcentaje = total === 0 ? 0 : Math.floor(sellados / total * 100)`. `total` son los stands del evento con `deleted_at IS NULL`; `sellados` son los sellos del asistente en esos stands. El 100 % solo se alcanza con todos sellados. Sin stands se muestra «Aún no hay stands» y no corresponde premio.
- Tramo que corresponde: el de mayor `porcentaje_minimo <= porcentaje`; si no hay ninguno, no corresponde premio.
- `stands.zone_id`: la sala no borrada con área del evento que contiene el punto `(map_x, map_y)`, con el borde incluido (tolerancia `1e-9`); si no hay ninguna, `NULL`. Como no hay solapes, como mucho hay una. Las salas sin área (`area_json IS NULL`, datos antiguos) nunca contienen stands.

## 4. Plan de Implementación

1. **SQL remoto.** TASK-39 añade `supabase/migrations/0010_task39_preparacion_y_areas.sql` para US-12.1 y US-12.2, actualiza `schema.sql`, `supabase/README.md` y el diagrama ER de `README.md`; las migraciones posteriores cubrirán logros, borrado y premios. Comprobación: `supabase/verificacion/05_task39_preparacion_zones.sql` prueba preparación, apertura y permisos de salas; aplicar las migraciones al proyecto remoto y ejecutar las verificaciones sigue siendo una operación de despliegue.
2. **Ciclo de vida del evento (TASK-39).** Migración SQLite de `abierto_at`, bajada en `eventosSync.ts`, `estaEnPreparacion(evento)` en `src/domain/eventos/` y el resultado `en_preparacion` en `membresia.ts` y `UnirseEventoScreen` («El evento aún se está preparando»). El organizador ve en Resumen el botón «Abrir evento», con confirmación y aviso sin conexión. Tests en `tests/`.
3. **Geometría del área (TASK-39 y TASK-40).** `src/domain/map/areaSala.ts`: validar el polígono (rango, 3–20 vértices, sin autointersección), comprobar solapes entre polígonos, calcular el centroide y `puntoEnArea` con el borde incluido. Tests con bordes, vértices, cóncavos y solapes.
4. **Salas con área (TASK-39).** Ampliar `manageZone.ts`: permiso por `puede gestionar` (STAFF del evento o ADMIN organizador, sustituye a la comprobación de rol actual), `area` obligatoria en salas nuevas, `map_x`/`map_y` como centroide y rechazo de solapes. Migración SQLite, `MapRepository` y `supabaseMapDataSource` con `area_json` y `creado_por`. `EventMapCanvas` pinta cada sala como polígono con el semáforo de aforo y su texto. El `STAFF` dibuja el área tocando puntos («Deshacer punto», «Cerrar sala»).
5. **Sala de cada stand (TASK-40).** `asignarSalaDeStand` en `src/domain/map/`, llamado desde `manageStand.ts` al guardar un stand y desde `manageZone.ts` al guardar una sala (recalcula todos los stands del evento y marca `PENDING` los que cambian). Tests.
6. **Quitar bonificaciones de zona (TASK-40).** Eliminar del dominio de gamificación el ×2, el ×3, `SECTOR_EXPLORER`, `FlashMissionAlertRequested` y la suscripción a `ZoneOccupancyChanged`. `applied_multiplier` queda solo para el ×1.5 de la ruleta y `zone_level_at_scan` se guarda `NULL`. Actualizar los tests y la Spec 04.
7. **Borrado (TASK-40).** Migración SQLite de `deleted_at`/`creado_por`, `puedeBorrar(perfil, elemento, evento)` en `src/domain/map/` con tests, y adaptadores para `borrar_stand` y `borrar_sala`. Requiere conexión y nunca se encola: sin red avisa «Necesitas conexión para borrar». Con el resultado `borrado`, se aplica en SQLite. Los elementos borrados desaparecen del mapa y del porcentaje.
8. **Logros configurables (TASK-41).** Migración SQLite de `event_achievements`, `validarLogro` en `src/domain/gamification/` (nombre de 1–60 caracteres, descripción ≤ 200, exactamente un origen, permiso de gestión), repositorio y sincronización con el patrón `PENDING`/`SYNCED`. Formularios de stand y sala con «Añadir logro», editar y quitar (quitar = `deleted_at`), y la lista de logros en la ficha del mapa.
9. **Conseguir logros (TASK-42).** Recrear `user_achievements` en SQLite. `desbloquearLogrosDeStand` al crear el sello y `desbloquearLogrosDeSala` al registrar un `ENTRY` válido (nuevo evento del bus `ZoneEntryRegistered`, publicado por `processDoorScan` en `src/domain/b2b/doorAccess.ts` cuando devuelve `ENTRY_GRANTED`; US-5.2, rama `Raul`). Inserción idempotente por `(user_id, achievement_id)`, `HapticFeedbackRequested` con `ACHIEVEMENT_UNLOCKED` y subida con `ON CONFLICT DO NOTHING`. Tests de no duplicación. El pasaporte muestra los logros conseguidos y los pendientes del evento. Hecho: el logro de stand se da en la misma transacción que el sello (`sellarDentroDeTransaccion` → `desbloquearLogros`, `domain/gamification/logrosConseguidos.ts`); el de sala, en el handler de `ZoneEntryRegistered` de `registerGamificationModule`. `syncGamification` sube `user_achievements` (un 23505 por `(user_id, achievement_id)` cuenta como confirmado) y baja los logros del miembro para que reciba los de sala guardados por el móvil del `STAFF`. La migración remota `0015_logros_conseguidos.sql` fija `evento_id` por trigger y cierra la RLS de `user_achievements` (`puede_dar_logro`).
10. **Progreso (TASK-43).** `calcularProgreso(stands, sellos, tramos)` en `src/domain/gamification/` con tests (sin stands, todos sellados, 2 de 3 → 66 %, stands borrados, sin tramos). `PassportScreen` muestra «66 % completado (2 de 3 stands)», una barra con `accessibilityRole="progressbar"` y el siguiente tramo, y se actualiza al conseguir un sello. Hecho: `calcularProgreso(sellos, tramos)`, `textoProgreso`, `textoSiguienteTramo` y `construirPasaporte` en `domain/gamification/passportView.ts`; `usePassport` lee estands, sellos, valoraciones y XP de SQLite y relee al cambiar sus tablas; el mock `passportMockData.ts` desaparece.
11. **Tramos y salida (TASK-44).** Migración SQLite de `prize_tiers`, `validarTramos` (porcentaje entero 0–100 sin repetir y premio de 1–100 caracteres) con tests y su editor desde Resumen. Pantalla de salida para `STAFF` y `ADMIN`: lee la pulsera con `useNfcReader()`, muestra el nombre, el porcentaje y el premio que corresponde, y con conexión llama a `entregar_premio` y muestra el resultado del servidor con texto. Hecho: dominio en `domain/gamification/premios.ts` (`validarTramos`, `calcularCambiosTramos`, lectura y textos de `consultar_premio`/`entregar_premio`), `database/PrizeTierRepository.ts` sincronizado con el mapa (`PENDING`/`SYNCED`), `usePassport` lee los tramos, editor `components/premios/EditorTramosModal` desde Resumen («Premios de salida», `STAFF` y `ADMIN` organizador, `puedeGestionarEvento`) y ruta `salida` (`SalidaPremioScreen` + `useSalidaPremio`) desde Puertas, protegida en `_layout.tsx`. La lectura de la pulsera se comparte con Puertas (`readWristband` en `domain/b2b/doorAccess.ts`). El porcentaje mostrado sale de `consultar_premio` (el móvil del `STAFF` no tiene los sellos ajenos). Migración remota `0016_premios.sql`, aplicada el 2026-12-05; `verificacion/11_premios.sql` todo `true`. Los sellos se suben al servidor (antes solo vivían en el móvil y `entregar_premio` contaba 0): `syncGamification` sube `user_stamps` primero (`ON CONFLICT (user_id, stand_id) DO NOTHING`) y `GamificationProvider` la lanza tras cada sello; la migración `0017_sellos_rls.sql` fija `evento_id` por trigger y cierra la RLS de `user_stamps` (INSERT solo propio y de miembro, sin UPDATE ni DELETE), aplicada el 2026-12-05 con `verificacion/12_sellos.sql` todo `true`.
12. **Datos demo.** Áreas para las salas demo, logros de ejemplo (uno en un stand y otro en una sala; una sala informativa sin logros) y tres tramos (0 %, 50 % y 100 %) en `demoSeedData.ts` y `supabase/seed.sql`, sincronizados (`tests/demoSeed.test.mjs`, que además valida las áreas, su centroide, que no se solapan y que contienen los stands de su sala). Hecho; en remoto se insertaron los logros y los tramos demo (las salas demo remotas ya tenían área de pruebas anteriores y el seed solo rellena las que no tienen).

## 5. Historias de Usuario

### [US-12.1] Preparar y abrir el evento (TASK-39)
- **Estado:** ✅ Implementada (migración, dominio, sincronización, UI y tests locales)
- **Como** `ADMIN` organizador
- **Quiero** que mi evento no admita asistentes hasta que lo abra
- **Para** que el `STAFF` prepare el mapa sin que nadie consiga sellos de algo que aún puede cambiar

**Criterios de Aceptación (Definition of Done):**
- [x] Un evento nuevo tiene `abierto_at = NULL`; los eventos existentes quedan abiertos tras la migración.
- [x] Con el evento en preparación, unirse con `codigo` devuelve `en_preparacion` y la app muestra «El evento aún se está preparando»; con `codigo_staff` funciona.
- [x] Solo el organizador ve «Abrir evento». Tras confirmar y con conexión, `abierto_at` queda fijado y los asistentes pueden unirse.
- [x] Sin conexión, «Abrir evento» muestra «Necesitas conexión para abrir el evento» y no cambia nada.
- [x] `abrir_evento` llamado por un `STAFF` devuelve `no_autorizado`. Sobre un evento ya abierto devuelve `ya_abierto`.

### [US-12.2] Crear y editar salas en el mapa (TASK-39)
- **Estado:** ✅ Implementada (validación geométrica, edición táctil, SQLite, sincronización y RLS)
- **Como** `STAFF` del evento
- **Quiero** dibujar las salas como áreas sobre el mapa
- **Para** que los asistentes sepan dónde están las charlas y cuánta gente hay

**Criterios de Aceptación (Definition of Done):**
- [x] Puedo crear una sala tocando de 3 a 20 puntos, con nombre y aforo entero positivo, y editar después el nombre, el aforo y la forma.
- [x] Se rechazan con un mensaje claro: nombre vacío, aforo ≤ 0, menos de 3 o más de 20 puntos, puntos fuera de `[0, 100]`, polígono que se corta a sí mismo y solape con otra sala del evento.
- [x] Un `ADMIN` organizador también puede; un `ATTENDEE` no ve los controles y la RLS rechaza su escritura.
- [x] `EventMapCanvas` pinta cada sala como un polígono sobre el plano con su semáforo de aforo y el porcentaje en texto, sin la cuadrícula automática.
- [x] El aforo de la sala sale de `access_logs` (`ENTRY` +1, `EXIT` −1) con `calculateZoneOccupancy`.
- [x] La sala se guarda en SQLite como `PENDING`, se ve sin conexión y se sube al recuperar la red.

### [US-12.3] Stands dentro o fuera de una sala y borrado (TASK-40)
- **Estado:** ✅ Implementada (geometría, asignación transaccional, borrado protegido por RPC, UI y tests locales)
- **TASK-40:** ✅ Completada
- **Como** `STAFF` del evento
- **Quiero** colocar stands dentro de una sala o sueltos, y borrar lo que creé por error mientras preparo el evento
- **Para** que el mapa refleje dónde están los juegos

**Criterios de Aceptación (Definition of Done):**
- [x] Al guardar un stand, `zone_id` es la sala que lo contiene, o `NULL` si no está en ninguna. Un stand justo en el borde queda dentro.
- [x] Al mover una sala o cambiar su forma, los stands que entran o salen de ella cambian de `zone_id` y quedan `PENDING`.
- [x] Ya no existe el ×2 por zona en verde, el ×3, `SECTOR_EXPLORER` ni la «Misión Relámpago»; un sello en una sala verde da 100 XP. La Spec 04 está actualizada.
- [x] En preparación, un `STAFF` puede borrar los stands y salas que creó, tras confirmarlo, y no ve «Borrar» en los de otro `STAFF`; el `ADMIN` organizador puede borrar cualquiera.
- [x] Con el evento abierto nadie ve «Borrar», y `borrar_stand`/`borrar_sala` devuelven `evento_abierto`.
- [x] Un `UPDATE` directo de `deleted_at` o `creado_por` por REST es rechazado mediante privilegios de columna y triggers.
- [x] Al borrar una sala, sus stands pasan a `zone_id = NULL` y siguen en el mapa; sus logros y los del stand borrado desaparecen.
- [x] Sin conexión, «Borrar» muestra «Necesitas conexión para borrar» y no cambia nada.

### [US-12.4] Configurar los logros de stands y salas (TASK-41)
- **Estado:** ✅ Implementada y validada (migración, dominio, sincronización, UI y tests locales); `0014` aplicada en remoto y `verificacion/09_logros.sql` todo `true`; validada en dispositivo y en web el 2026-12-05 (añadir y quitar un logro de sala sube a `event_achievements` y la ficha del mapa lo lista)
- **Como** `STAFF` del evento
- **Quiero** añadir logros al crear un stand o una sala y editarlos después
- **Para** premiar actividades y asistencia sin tener que borrar el stand si me equivoco

**Criterios de Aceptación (Definition of Done):**
- [x] Al crear o editar un stand o una sala puedo añadir, editar y quitar logros con nombre (1–60 caracteres) y descripción opcional (≤ 200).
- [x] Puedo guardar un stand o una sala sin logros.
- [x] Los logros se pueden editar con el evento abierto; quitar uno no retira los ya conseguidos. *(Cambiado por la Spec 17: el pasaporte ya no muestra los logros quitados.)*
- [x] La ficha del stand o la sala en el mapa lista sus logros.
- [x] Un `ATTENDEE` no puede crear logros: no ve los controles y la RLS rechaza la escritura.
- [x] Los cambios se guardan en SQLite como `PENDING` y se suben al recuperar la red.

### [US-12.5] Conseguir los logros de stands y salas (TASK-42)
- **Estado:** ✅ Implementada (dominio, SQLite, sincronización, RLS y tests locales); `0015` aplicada en remoto el 2026-12-05 y `verificacion/10_logros_conseguidos.sql` todo `true`; validada en web contra Supabase el 2026-12-05 (sello con dos logros, entrada en sala desde Puertas, sin duplicados al repetir, logro de sala bajado al pasaporte del asistente, sin XP); pendiente de validar en dispositivo con NFC real y vibración
- **Como** asistente
- **Quiero** conseguir los logros de un stand al sellarlo y los de una sala al entrar
- **Para** que lo que hago en el evento quede en mi pasaporte

**Criterios de Aceptación (Definition of Done):**
- [x] Al conseguir el sello de un stand con dos logros, obtengo esos dos logros.
- [x] Al registrarse mi `ENTRY` válido en una sala (`processDoorScan` devuelve `ENTRY_GRANTED`), obtengo sus logros; `ENTRY_DENIED` y `EXIT_REGISTERED` no dan nada.
- [x] Volver a escanear el stand o entrar otra vez en la sala no crea filas nuevas en `user_achievements`.
- [x] Sin conexión, el logro aparece al instante y, al sincronizar, hay una sola fila remota por `(user_id, achievement_id)`, aunque dos dispositivos registren la misma entrada.
- [x] Al desbloquear un logro se publica `HapticFeedbackRequested` con `ACHIEVEMENT_UNLOCKED` y el pasaporte lo marca como conseguido.
- [x] Los logros configurables no generan filas en `xp_transactions`.

### [US-12.6] Ver mi progreso en el pasaporte (TASK-43)
- **Estado:** ✅ Implementada (dominio, lectura de SQLite con los tramos de `prize_tiers`, UI y tests locales); pendiente de validar en dispositivo
- **Como** asistente
- **Quiero** ver qué porcentaje del evento he completado
- **Para** saber cuántos stands me faltan y qué premio puedo conseguir

**Criterios de Aceptación (Definition of Done):**
- [x] Con 2 de 3 stands sellados, el pasaporte muestra «66 % completado (2 de 3 stands)».
- [x] Los stands dentro de salas cuentan; la asistencia a salas no.
- [x] Sin stands, muestra «Aún no hay stands» y 0 %.
- [x] La barra de progreso es accesible (`progressbar` con su valor) y el porcentaje también se ve en texto.
- [x] Muestra el siguiente tramo («Al 100 %: Camiseta») o «Has alcanzado el premio máximo».
- [x] El porcentaje se actualiza al conseguir un sello sin reiniciar la app y funciona sin conexión.

### [US-12.7] Escaneo de salida y entrega del premio (TASK-44)
- **Estado:** ✅ Implementada (dominio, SQLite, sincronización, RPC, UI y tests locales); `0016` aplicada en remoto el 2026-12-05 y `verificacion/11_premios.sql` todo `true`; pendiente de validar en dispositivo con NFC real
- **Como** `STAFF` del evento
- **Quiero** escanear la pulsera de un asistente a la salida
- **Para** ver cuánto ha completado y entregarle el premio que le corresponde una sola vez

**Criterios de Aceptación (Definition of Done):**
- [x] El `STAFF` o el `ADMIN` organizador configuran los tramos (porcentaje entero 0–100 sin repetir y texto del premio); el dominio rechaza los valores no válidos.
- [x] Al escanear la pulsera con `NfcReader` (también simulado) se muestran el nombre, el porcentaje y el premio que corresponde, o «Sin premio».
- [x] «Entregar premio» llama a `entregar_premio`. El premio y el porcentaje mostrados después son los que devuelve el servidor.
- [x] Dos móviles que entregan a la vez a la misma persona: uno ve «Premio entregado» y el otro «Ya se entregó: <premio>, <hora>». Solo hay una fila en `prize_deliveries`.
- [x] Sin conexión, la pantalla avisa «Necesitas conexión para entregar el premio» y no entrega nada.
- [x] Cada resultado se comunica con texto, no solo con color.
- [x] Solo el `STAFF` del evento o el `ADMIN` organizador pueden abrir la pantalla.
- [x] `npm run test:domain`, `npx tsc --noEmit`, `npx expo lint` y `npm test` pasan.

## 6. Decisiones Tomadas y Descartadas

- **Sí:** fase de preparación con `eventos.abierto_at`. Coherente con `finalizado_at`; `NULL` significa en preparación.
- **No:** columna `estado` enumerada. Duplicaría `finalizado_at` y obligaría a migrarlo.
- **Sí:** en preparación solo se une el `STAFF`, con `codigo_staff`. El `STAFF` necesita estar dentro para montar el mapa.
- **Sí:** solo el `ADMIN` organizador abre el evento, por RPC, con conexión y sin encolar. Es un cambio de estado global, como finalizar.
- **Sí:** abrir es irreversible. Volver a preparación permitiría borrar stands con sellos ya conseguidos.
- **Sí:** borrar solo en preparación, el creador o el `ADMIN`. Como no hay asistentes, no se pierde ningún sello ni logro y el porcentaje no cambia por un borrado.
- **Sí:** editar lo puede hacer cualquier `STAFF` del evento. Permite corregir errores de un compañero; solo el borrado depende del autor.
- **Sí:** `creado_por` con `DEFAULT auth.uid()`. El servidor fija el autor; las filas antiguas (`NULL`) solo las borra el `ADMIN`.
- **No:** reutilizar `stands.owner_id`. Es el expositor dueño del stand, no quien lo creó.
- **Sí:** borrado por RPC con conexión, nunca encolado, más un trigger que bloquea cambiar `deleted_at` por `UPDATE`. Un borrado encolado desde un móvil sin red podría llegar después de abrir el evento. Una policy no puede comparar la fila antigua con la nueva.
- **Sí:** área como `area_json` con 3–20 puntos. Una sola fila por sala se sincroniza de forma atómica; un rectángulo es un polígono de 4.
- **No:** tabla `zone_vertices`. Varias filas por sala que sincronizar juntas.
- **No:** solo rectángulos. Incumple el criterio de polígono de la TASK-38.
- **Sí:** `map_x`/`map_y` de la sala como centroide. Sirven para la etiqueta y mantienen compatible el código de la Spec 03.
- **Sí:** prohibir solapes y contar el borde como dentro. Garantiza una sola sala por stand sin reglas de desempate.
- **Sí:** `required_role` se mantiene (lo usa `accessValidator`, por ejemplo para una sala VIP). `current_capacity` sigue obsoleta, como dice la Spec 03.
- **Sí:** tabla `event_achievements` con `stand_id` o `zone_id`, y `user_achievements.achievement_id`. Reutiliza la tabla de logros conseguidos y la unicidad por persona.
- **No:** catálogo con tabla puente N:M. Más tablas sin un caso de uso que lo pida.
- **No:** JSON de logros en `stands`/`zones`. Sin FK ni unicidad por logro.
- **Sí:** los logros configurables no dan XP y son visibles antes de conseguirlos. Animan a visitar; las insignias ocultas siguen siendo las de la Spec 04.
- **Sí:** eliminar también la «Misión Relámpago». Anunciaba el ×2 de zona, que ya no existe.
- **Sí:** porcentaje con `Math.floor`. El 100 % solo se alcanza con todos los stands sellados.
- **Sí:** un solo premio por persona y evento, el del tramo más alto. Editar tramos con el evento abierto afecta a las entregas futuras; `prize_deliveries` guarda una copia del texto entregado.
- **No:** tramos acumulativos ni JSON en `gamification_config`.
- **Sí:** `entregar_premio` recalcula el porcentaje en el servidor. El dato local del `STAFF` puede estar desactualizado; el servidor decide.
- **Sí:** el escaneo de salida solo consulta y entrega. No se registra la salida del recinto.
- **Sí:** `consultar_premio` muestra el porcentaje del servidor antes de entregar. El móvil del `STAFF` no tiene los sellos de los asistentes (solo se suben), así que un «porcentaje local» saldría 0 %. Sin red se identifica la pulsera y se avisa «Necesitas conexión para entregar el premio».
- **Sí:** la pantalla de salida es una ruta propia (`salida`) que se abre desde Puertas, y el editor de tramos un modal desde Resumen. No añade pestañas.
- **Sí:** cambiar el porcentaje de un tramo crea uno nuevo y quita el anterior. Así la subida (primero los quitados) nunca choca con la unicidad remota, aunque se intercambien porcentajes.

## 7. Riesgos Identificados

| Riesgo | Mitigación |
| --- | --- |
| Sellos aún no sincronizados al llegar a la salida: el servidor calcula un porcentaje menor que el del móvil del asistente | Cada sello se sube en cuanto hay red. La pantalla muestra el resultado del servidor; si el asistente ve más en su pasaporte, puede conectarse y sincronizar antes de recoger el premio. |
| Un `STAFF` sin red cree que el evento sigue en preparación | El borrado va por RPC con conexión; el servidor responde `evento_abierto`, y al sincronizar se baja `abierto_at`. |
| Un stand nuevo con el evento abierto baja el porcentaje de quien ya iba al 100 % | Se acepta: el premio se decide al entregar. Se documenta para el `STAFF`. |
| Recalcular la sala de todos los stands al editar una sala con muchos stands | Punto en polígono de ≤ 20 vértices por stand; se hace en una transacción SQLite. |
| Recrear `user_achievements` en SQLite pierde datos | La migración copia las filas en la misma transacción y un test de migración lo comprueba. |
| Salas demo sin área (`area_json = NULL`) | El seed les añade área. Las salas sin área se pintan como marcador y no contienen stands. |
| Dos móviles crean sin red tramos con el mismo porcentaje | El segundo en subir recibe `23505`: su tramo queda `PENDING` (no bloquea el mapa) hasta que alguien lo edite o lo quite. |
| El logro de sala se crea en el móvil del `STAFF` que registra el `ENTRY` | Se sube con `ON CONFLICT DO NOTHING` y el pasaporte del asistente lo recibe al sincronizar. |

## Lo que **no** incluye este spec

- Retos de los stands (cuestionarios y minijuegos): Spec 13.
- Volver a poner en preparación un evento abierto.
- Borrar stands o salas con el evento abierto.
- XP de los logros configurables.
- Registro de la salida del recinto.
- Premios acumulativos.
- Salas anidadas o solapadas.
