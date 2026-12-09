# Spec 13: Retos de Stands — Cuestionarios y Minijuegos

**Tarea:** TASK-45 (#63) — Spec 13 - Requisitos de los Retos de Stands
**Owner:** @Samu
**Rama:** `Samu`
**Estado:** 📝 Aprobado
**Depende de:** Spec 04 (gamificación), Spec 09b (roles en `evento_miembros`), Spec 12 (fases del evento, stands y `puede_gestionar_evento`), Spec 13b (catálogo de minijuegos y `MinijuegoReto`) y Spec 14b (`ValorarStandModal`)
**Desbloquea:** TASK-46 (vincular EXHIBITOR con su stand), TASK-48 (#66, configurar el reto), TASK-49 (#67, jugar el reto para conseguir el sello)
**Fecha:** 2026-12-04
**Objetivo:** Que cada stand pueda tener un reto (cuestionario o minijuego) que el asistente debe superar, en como mucho 3 intentos y sin conexión, para conseguir su sello.

> **Modificada por la [Spec 17](17-ajustes-retos-logros-avisos.md) (2026-12-08):**
> - Un stand tiene cero o un reto **de cada tipo**, y el asistente elige cuál jugar.
> - El quiz tiene 1 intento y el juego 3. El primer intento bloquea el otro tipo.
> - El quiz muestra si cada respuesta es correcta.
> - El sello ya no da XP.
>
> Donde este documento diga otra cosa, manda la Spec 17.

## 1. Descripción Funcional

### Reto de un stand

Un stand tiene cero o un reto. Hay dos tipos:

- **`CUESTIONARIO`:** de 1 a 10 preguntas tipo test, cada una con 2 a 4 opciones y una sola correcta. Se supera con al menos `aciertos_minimos` aciertos. Puede tener un límite opcional de segundos por pregunta: al agotarse, la pregunta cuenta como fallada y se pasa a la siguiente. En cada intento se barajan las preguntas y las opciones.
- **`MINIJUEGO`:** un juego del catálogo de la Spec 13b (`serpentina`, `caida`). Se supera si `finalScore >= puntuacion_minima`. Puede tener un límite opcional de tiempo, que gestiona `MinijuegoReto` (`limiteSegundos`).

El cuestionario sustituye a la Micro-Trivia de la Spec 04 (US-04.1). Superar un reto no da XP: el sello sigue dando sus 100 XP.

### Flujo del asistente

1. Escanea la etiqueta del stand en `ScannerScreen`.
2. Si ya tiene el sello: «Ya tenías este sello». No se juega.
3. Si el stand no tiene reto: sello directo, como ahora.
4. Si tiene reto y ya gastó los 3 intentos: «Has agotado los 3 intentos de este reto». No hay sello.
5. Si tiene reto e intentos: la app muestra el tipo, la condición para superarlo y «Intento N de 3», y abre la pantalla del reto.
6. Al terminar el intento:
   - **Superado:** en una sola transacción se guardan el intento y el sello (+100 XP, `STAMP_SUCCESS`, logros de la Spec 12). Después se abre `ValorarStandModal` (Spec 14b).
   - **No superado:** se guarda el intento y se muestra el resultado (aciertos o puntuación) con «Jugar otra vez» si quedan intentos. «Jugar otra vez» vuelve a montar `MinijuegoReto` con otra `key` o baraja de nuevo el cuestionario.

**Qué cuenta como intento:**

| Situación | ¿Cuenta? | Resultado |
| --- | --- | --- |
| Termina y supera la condición | Sí | `SUPERADO` |
| Termina y no la supera (también por tiempo) | Sí | `FALLADO` |
| Pulsa «Salir» o cierra la app a mitad | Sí | `ABANDONADO` |
| Error de carga antes de `listo` | No | — |
| `juegoId` desconocido («no disponible», Spec 13b) | No | — |

El intento se registra como `ABANDONADO` y `en_curso` en cuanto empieza (primera pregunta mostrada o `listo` del juego), y se cierra al terminar. Así, cerrar la app a mitad también gasta el intento.

Los intentos se cuentan por persona y stand, aunque el reto se edite o se cambie de tipo. Si el reto se borra, el stand vuelve a sellarse directamente.

### Vínculo EXHIBITOR ↔ stand

El expositor de un stand es `stands.owner_id`. Un stand tiene como mucho un expositor; un expositor puede tener varios stands. Lo asigna el `STAFF` del evento o el `ADMIN` organizador desde la ficha del stand en el mapa, con un selector de los miembros `EXHIBITOR` del evento (sustituye al campo UUID libre actual).

### Configurar el reto

| Quién | Dónde | Qué stands |
| --- | --- | --- |
| `EXHIBITOR` | Pestaña «Mi stand» (`mi-stand`) | Los suyos (`owner_id = auth.uid()`) |
| `STAFF` del evento y `ADMIN` organizador | Ficha del stand en `MapScreen` | Todos los del evento |

El formulario permite crear, editar y quitar el reto en cualquier fase del evento. Quitar el reto es borrado lógico (`deleted_at`). Los intentos ya hechos se mantienen.

La pestaña «Mi stand» la ve todo `EXHIBITOR` del evento. Lista sus stands con su reto, o «No tienes stands asignados».

## 2. Alcance

**Incluido:**

- Tabla `stand_retos` (local y remota) con validación de dominio y RLS.
- Tabla `reto_intentos`, append-only, que se sube y no se baja.
- Selector de expositor en la ficha del stand (TASK-46).
- Pestaña `mi-stand` para el `EXHIBITOR` y editor del reto (TASK-48).
- Editor del reto en la ficha del stand del mapa para `STAFF` y `ADMIN` organizador (TASK-48).
- Pantalla del reto: cuestionario con barajado y límite por pregunta, y minijuego con `MinijuegoReto` (TASK-49).
- Integración en `processStampScan` y `useStampScanner`: reto antes del sello, intentos y apertura de `ValorarStandModal` tras superarlo.
- Retirada de la Micro-Trivia: el dominio deja de usar `stand_trivia` y de generar XP `TRIVIA`. Actualización de la Spec 04.
- Datos demo: un stand con cuestionario y otro con minijuego en `demoSeedData.ts` y `supabase/seed.sql`.
- Diagramas ER de `README.md` y `CLAUDE.md` actualizados.

**Fuera de alcance:**

- Validación del reto en el servidor.
- Estadísticas de intentos para el expositor o el organizador.
- Conceder intentos extra o reiniciar intentos.
- Bajar los intentos al cambiar de móvil o reinstalar.
- Varios expositores por stand.
- XP por superar el reto.
- Nuevos minijuegos (guía de la Spec 13b).
- Impedir que un `EXHIBITOR` selle su propio stand.

## 3. Modelo de Datos

### Supabase (`supabase/migrations/0013_retos_de_stands.sql`, reflejada en `schema.sql`)

```sql
CREATE TABLE stand_retos (
  id                    UUID PRIMARY KEY,
  evento_id             UUID NOT NULL REFERENCES eventos(id) ON DELETE CASCADE,
  stand_id              UUID NOT NULL REFERENCES stands(id),
  tipo                  TEXT NOT NULL CHECK (tipo IN ('CUESTIONARIO','MINIJUEGO')),
  -- CUESTIONARIO
  preguntas_json        JSONB,      -- [{ "enunciado": "...", "opciones": ["a","b"], "correcta": 0 }]
  aciertos_minimos      SMALLINT,
  segundos_por_pregunta SMALLINT CHECK (segundos_por_pregunta BETWEEN 5 AND 120),
  -- MINIJUEGO
  minijuego_id          TEXT,       -- id estable del catálogo de la Spec 13b
  puntuacion_minima     INTEGER CHECK (puntuacion_minima > 0),
  limite_segundos       SMALLINT CHECK (limite_segundos BETWEEN 10 AND 600),
  creado_por            UUID REFERENCES users(id) DEFAULT auth.uid(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),   -- trigger set_updated_at
  deleted_at            TIMESTAMPTZ,
  CONSTRAINT stand_retos_tipo_coherente CHECK (
    (tipo = 'CUESTIONARIO' AND jsonb_typeof(preguntas_json) = 'array'
       AND jsonb_array_length(preguntas_json) BETWEEN 1 AND 10
       AND aciertos_minimos BETWEEN 1 AND jsonb_array_length(preguntas_json)
       AND minijuego_id IS NULL AND puntuacion_minima IS NULL AND limite_segundos IS NULL)
    OR
    (tipo = 'MINIJUEGO' AND minijuego_id IS NOT NULL AND puntuacion_minima IS NOT NULL
       AND preguntas_json IS NULL AND aciertos_minimos IS NULL AND segundos_por_pregunta IS NULL)
  )
);
CREATE UNIQUE INDEX stand_retos_stand_key ON stand_retos (stand_id) WHERE deleted_at IS NULL;

CREATE TABLE reto_intentos (
  id          UUID PRIMARY KEY,
  reto_id     UUID NOT NULL REFERENCES stand_retos(id),
  stand_id    UUID NOT NULL REFERENCES stands(id),
  evento_id   UUID NOT NULL REFERENCES eventos(id),   -- lo fija un trigger desde stand_id
  user_id     UUID NOT NULL REFERENCES users(id) DEFAULT auth.uid(),
  resultado   TEXT NOT NULL CHECK (resultado IN ('SUPERADO','FALLADO','ABANDONADO')),
  aciertos    SMALLINT,   -- solo CUESTIONARIO
  puntuacion  INTEGER,    -- solo MINIJUEGO
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

- `minijuego_id` no tiene `CHECK` contra el catálogo: un juego nuevo no debe obligar a migrar. Lo valida el dominio.
- Un cambio en la forma de `preguntas_json` (texto, número de opciones, índice de la correcta) lo valida el dominio; el servidor solo comprueba que es un array de 1 a 10.

**Funciones y policies:**

- `puede_editar_reto(p_stand_id uuid) → boolean` (`SECURITY DEFINER`): `puede_gestionar_evento(evento_id)` o (`stands.owner_id = auth.uid()` y `es_miembro(evento_id)` con `rol = 'EXHIBITOR'`), con el evento sin finalizar.
- `stand_retos`: SELECT con `es_organizador(evento_id) OR es_miembro(evento_id)`; INSERT y UPDATE con `puede_editar_reto(stand_id)`; sin DELETE.
- `reto_intentos`: INSERT con `user_id = auth.uid()` y `es_miembro(evento_id)`; SELECT para `user_id = auth.uid()` o `puede_gestionar_evento(evento_id)`; sin UPDATE ni DELETE.
- `stands.owner_id` solo lo cambian quienes ya pueden actualizar `stands` (`puede_gestionar_evento`). El `EXHIBITOR` no gana permisos sobre `stands`.

### SQLite (migración al final de `MIGRATIONS`, `user_version` 18)

- `stand_retos`: mismas columnas (JSON como `TEXT`), más `sync_status TEXT NOT NULL DEFAULT 'SYNCED' CHECK (sync_status IN ('PENDING','SYNCED'))`. Se sincroniza con el patrón de stands y salas (`syncMapAndOccupancy`).
- `reto_intentos`: mismas columnas, más `en_curso INTEGER NOT NULL DEFAULT 1 CHECK (en_curso IN (0,1))` y `synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0,1))`. Se crea con `resultado = 'ABANDONADO'` y `en_curso = 1` al empezar. Al terminar se fija el resultado y `en_curso = 0`. Al abrir la app, los intentos con `en_curso = 1` pasan a `en_curso = 0` y quedan `ABANDONADO`.
- `syncGamification` sube solo las filas con `en_curso = 0` y `synced = 0`, con `INSERT … ON CONFLICT (id) DO NOTHING`. En remoto `reto_intentos` no tiene UPDATE: cada intento llega una sola vez y ya cerrado.

### Dominio (`src/domain/retos/`, sin React Native ni Expo)

```ts
export const MAX_INTENTOS_RETO = 3;

export interface PreguntaCuestionario {
  enunciado: string;          // 1–200 caracteres tras recortar
  opciones: readonly string[]; // 2–4, cada una 1–100 caracteres, sin repetir
  correcta: number;            // índice en `opciones`
}

export type RetoStand =
  | { id: UUID; standId: UUID; tipo: 'CUESTIONARIO'; preguntas: readonly PreguntaCuestionario[];
      aciertosMinimos: number; segundosPorPregunta: number | null }
  | { id: UUID; standId: UUID; tipo: 'MINIJUEGO'; minijuegoId: string;
      puntuacionMinima: number; limiteSegundos: number | null };

export type ResultadoIntento = 'SUPERADO' | 'FALLADO' | 'ABANDONADO';

export type RetoErrorCode =
  | 'SIN_PREGUNTAS' | 'DEMASIADAS_PREGUNTAS' | 'ENUNCIADO_INVALIDO' | 'OPCIONES_INVALIDAS'
  | 'CORRECTA_INVALIDA' | 'ACIERTOS_MINIMOS_INVALIDOS' | 'SEGUNDOS_INVALIDOS'
  | 'MINIJUEGO_DESCONOCIDO' | 'PUNTUACION_INVALIDA' | 'LIMITE_INVALIDO' | 'NO_AUTORIZADO';

export function validarReto(reto: RetoStand): void;                      // lanza RetoError
export function puedeEditarReto(perfil: PerfilActivo, stand: Stand): boolean;
export function estadoRetoDelAsistente(intentos: readonly ResultadoIntento[]):
  { superado: boolean; intentosRestantes: number };
export function barajarCuestionario(p: readonly PreguntaCuestionario[], azar: () => number):
  PreguntaCuestionario[];                                                // baraja preguntas y opciones
export function corregirCuestionario(reto, respuestas: readonly (number | null)[]): ResultadoIntento;
export function corregirMinijuego(reto, finalScore: number): ResultadoIntento;
```

`processStampScan` (`domain/nfc/stampScan.ts`) gana dos resultados: `CHALLENGE_REQUIRED { stand, reto, intentosRestantes }` y `CHALLENGE_EXHAUSTED { stand }`. El sello tras superar el reto lo crea `completarReto` en `domain/gamification/`, que reutiliza la transacción de `stamp.ts`.

## 4. Plan de Implementación

Cada paso deja `npm run test:domain`, `npx tsc --noEmit`, `npm run lint` y `npm test` en verde.

1. **Dominio del reto.** Crear `src/domain/retos/` con `validarReto`, `estadoRetoDelAsistente`, `barajarCuestionario` y la corrección. Tests en `tests/retos*.test.mjs`: una pregunta como mínimo, una sola correcta, `aciertos_minimos ≤ nº de preguntas`, umbral > 0, juego existente en `MINIJUEGOS`, barajado determinista con `azar` inyectado.
2. **SQL remoto.** `supabase/migrations/0013_retos_de_stands.sql` con tablas, trigger de `evento_id`, `puede_editar_reto` y policies. Actualizar `schema.sql`, `supabase/README.md` y un script `supabase/verificacion/08_retos.sql`. Aplicarla también en el proyecto remoto.
3. **SQLite y repositorio.** Migración local 18 y `RetoRepository` en `src/database/` (leer el reto de un stand, guardar como `PENDING`, intentos de un usuario en un stand, insertar y cerrar intentos).
4. **Sincronización.** `stand_retos` en `supabaseMapDataSource` y `syncMapAndOccupancy` (subida `PENDING`, bajada en el snapshot). `reto_intentos` en `syncGamification` y `supabaseGamificationRemote` (solo subida).
5. **Expositor del stand (TASK-46).** Selector de miembros `EXHIBITOR` en la ficha del stand de `MapScreen`. `pestanasPorPerfil` añade `mi-stand` al `EXHIBITOR`. Ruta `src/app/(tabs)/mi-stand.tsx` → `MiStandScreen` con la lista de sus stands.
6. **Editor del reto (TASK-48).** Componente `EditorReto` en `src/components/retos/`, usado desde `MiStandScreen` y desde la ficha del stand en `MapScreen`. Elige tipo, preguntas y opciones, o juego del catálogo, umbral y límite. Errores de `validarReto` con texto.
7. **Reto en el escaneo (TASK-49).** `processStampScan` consulta el reto y los intentos antes de sellar. `useStampScanner` expone `retoPendiente`. Retirar la Micro-Trivia de `stamp.ts` (`trivia_result = 'SKIPPED'`) y actualizar la Spec 04.
8. **Pantalla del reto (TASK-49).** `RetoStandScreen` (ruta `reto/[standId]`): cuestionario con barajado y cuenta atrás por pregunta, o `MinijuegoReto`; registra el intento al empezar, lo cierra al terminar o salir, y si se supera llama a `completarReto` y abre `ValorarStandModal`. Al abrir la app, los intentos a medias quedan `ABANDONADO`.
9. **Aviso del sello (TASK-49, cierre; US-13.7).** `anunciarSelloConseguido` en `domain/gamification/` con su test. Llamarla en `useStampScanner` y en `useRetoStand` justo antes de `anunciarLogrosConseguidos`, solo con `NEW_STAMP`. El consumidor de `GamificationProvider` ignora `STAMP_SUCCESS` para no vibrar dos veces. Tests con un bus espía.
10. **Datos demo y documentación.** Un cuestionario y un minijuego en `demoSeedData.ts` y `supabase/seed.sql` (`tests/demoSeed.test.mjs`). Diagramas ER de `README.md` y secciones de `CLAUDE.md`.

## 5. Historias de Usuario

### [US-13.1] Vincular un expositor con su stand (TASK-46)
- **Como** `STAFF` del evento
- **Quiero** asignar un `EXHIBITOR` a un stand
- **Para** que el expositor configure su propio reto

**Criterios de Aceptación (Definition of Done):**
- [ ] La ficha del stand muestra un selector con los miembros `EXHIBITOR` del evento y la opción «Sin expositor»; ya no hay campo UUID libre.
- [ ] El cambio se guarda en `stands.owner_id` como `PENDING` y se sube al recuperar la red.
- [ ] Un `EXHIBITOR` del evento ve la pestaña «Mi stand» con sus stands, o «No tienes stands asignados».
- [ ] Un `EXHIBITOR` no puede cambiar `owner_id`: la RLS de `stands` rechaza su `UPDATE`.

### [US-13.2] Configurar el reto de un stand (TASK-48)
- **Como** `EXHIBITOR` de un stand (o `STAFF`/`ADMIN` organizador)
- **Quiero** crear, editar o quitar un cuestionario o un minijuego en el stand
- **Para** que conseguir el sello requiera una actividad

**Criterios de Aceptación (Definition of Done):**
- [ ] Puedo crear un cuestionario de 1 a 10 preguntas, cada una con 2 a 4 opciones y una correcta, con `aciertos_minimos` y un límite opcional de 5–120 s por pregunta.
- [ ] Puedo crear un minijuego eligiendo un juego de `MINIJUEGOS`, una puntuación mínima > 0 y un límite opcional de 10–600 s.
- [ ] Se rechaza con un mensaje de texto cada código de `RetoError`.
- [ ] Un stand tiene como mucho un reto activo.
- [ ] Puedo editar o quitar el reto con el evento en preparación y abierto; los intentos ya hechos se mantienen.
- [ ] Un `EXHIBITOR` solo edita el reto de sus stands; un `ATTENDEE` no ve el editor y la RLS rechaza su escritura.
- [ ] El reto se guarda en SQLite como `PENDING`, se ve sin conexión y se sube al recuperar la red.

### [US-13.3] Superar el reto para conseguir el sello (TASK-49)
- **Como** asistente
- **Quiero** superar el reto de un stand al escanearlo
- **Para** conseguir su sello

**Criterios de Aceptación (Definition of Done):**
- [ ] Un stand sin reto se sella al escanearlo, como antes.
- [ ] Un stand con reto muestra el tipo, la condición y «Intento N de 3» antes de empezar.
- [ ] Cuestionario: preguntas y opciones salen en otro orden en cada intento; al agotarse el tiempo de una pregunta cuenta como fallada.
- [ ] Minijuego: `finalScore >= puntuacion_minima` lo supera; el límite de tiempo lo aplica `MinijuegoReto`.
- [ ] Al superarlo se crean, en una transacción, el intento `SUPERADO`, el sello y la XP de 100, y se abre `ValorarStandModal`.
- [ ] Un stand ya sellado muestra «Ya tenías este sello» y no abre el reto.
- [ ] Todo funciona en modo avión.

### [US-13.4] Límite de 3 intentos (TASK-49)
- **Como** organizador
- **Quiero** que cada asistente tenga 3 intentos por reto
- **Para** que el sello no se consiga probando sin límite

**Criterios de Aceptación (Definition of Done):**
- [ ] Terminar sin superar el reto, salir a mitad o cerrar la app a mitad gastan un intento.
- [ ] Un error de carga antes de `listo` o un juego «no disponible» no gastan intento.
- [ ] Tras 3 intentos sin superarlo, escanear el stand muestra «Has agotado los 3 intentos de este reto» y no hay sello.
- [ ] Editar o cambiar el tipo del reto no reinicia los intentos; quitar el reto permite sellar directamente.
- [ ] Cada intento llega una sola vez a `reto_intentos` remoto.

### [US-13.5] Sustituir la Micro-Trivia (TASK-49)
**Criterios de Aceptación (Definition of Done):**
- [ ] El sello ya no consulta `stand_trivia` y guarda `trivia_result = 'SKIPPED'`.
- [ ] El dominio ya no genera `xp_transactions` `TRIVIA`.
- [ ] La US-04.1 de la Spec 04 está marcada como sustituida por esta spec.

### [US-13.6] Accesibilidad del reto
**Criterios de Aceptación (Definition of Done):**
- [ ] Cada opción del cuestionario es un botón de al menos 44 pt con `accessibilityLabel` y `accessibilityState.selected`.
- [ ] La cuenta atrás y el resultado (aciertos, puntuación, intentos restantes) se muestran y se anuncian con texto.
- [ ] `npm run test:domain`, `npx tsc --noEmit`, `npx expo lint` y `npm test` pasan.

### [US-13.7] Aviso del sello conseguido (TASK-49, cierre)
- **Como** asistente
- **Quiero** notar una vibración al conseguir un sello, con reto o sin él
- **Para** saber que lo tengo sin leer la pantalla

Cubre el único criterio de cierre de la TASK-49 (#67) que faltaba: «se publica `STAMP_SUCCESS`». El tipo `HapticFeedbackKind` ya incluye `'STAMP_SUCCESS'` (`domain/gamification/events.ts`), pero nadie lo publica.

**Criterios de Aceptación (Definition of Done):**
- [ ] Una función de dominio `anunciarSelloConseguido(bus, clock)` en `domain/gamification/` publica `HapticFeedbackRequested { v: 1, kind: 'STAMP_SUCCESS', requestedAt }`.
- [ ] Se publica una sola vez por sello nuevo (`NEW_STAMP`): en `useStampScanner` (stand sin reto) y en `useRetoStand` (reto superado).
- [ ] No se publica con `ALREADY_STAMPED`, `STAND_UNAVAILABLE`, `CHALLENGE_REQUIRED`, `CHALLENGE_EXHAUSTED`, un reto no superado ni un error.
- [ ] Si el sello trae logros, se publica primero `STAMP_SUCCESS` y después `ACHIEVEMENT_UNLOCKED`, como hoy (`anunciarLogrosConseguidos`).
- [ ] Una sola vibración por sello: la pantalla que sella ya vibra (`playHaptic`), así que el consumidor de `GamificationProvider` ignora `STAMP_SUCCESS` y sigue vibrando con el resto de avisos.
- [ ] El texto en pantalla y el anuncio al lector de pantalla no cambian.
- [ ] Test de dominio: `anunciarSelloConseguido` publica un evento con `kind: 'STAMP_SUCCESS'` y la hora del reloj inyectado.
- [ ] Tests de `RetoStandScreen`: el bus recibe `STAMP_SUCCESS` con un sello nuevo y no con un stand ya sellado, con un reto fallado ni con un `ALREADY_STAMPED` tras superar el reto. Test de `GamificationProvider`: `STAMP_SUCCESS` no vibra y `ACHIEVEMENT_UNLOCKED` sí.
- [ ] `npm run test:domain`, `npx tsc --noEmit`, `npx expo lint` y `npm test` pasan.

**Correspondencia con los criterios de cierre de la issue #67:**

| Criterio de la issue | Dónde se cumple |
| --- | --- |
| Escanear un stand con reto abre el cuestionario o el minijuego; sin reto se sella | US-13.3 (`CHALLENGE_REQUIRED`, ruta `reto/[standId]`) |
| Al superarlo: sello `UNIQUE(user_id, stand_id)`, logros del stand (TASK-42) y `STAMP_SUCCESS` | US-13.3 (`completarReto`, `NEW_STAMP.logros`) y US-13.7 |
| Si no se supera, el intento se guarda y se puede reintentar «según el límite configurado»; se muestran los intentos restantes | US-13.4. El límite es fijo de 3 (`MAX_INTENTOS_RETO`, ver *Decisiones*); «configurado» se lee como esa constante |
| Un stand ya sellado no vuelve a jugar el reto | US-13.3 («Ya tenías este sello») |
| Sin conexión; intentos y sello se sincronizan sin duplicados | US-13.3, US-13.4 (`reto_intentos` con `ON CONFLICT (id) DO NOTHING`) y la subida de sellos de la Spec 12 (TASK-44, `0017_sellos_rls.sql`) |
| Tests de dominio de evaluación, límite de intentos y sellos no duplicados | Paso 1 del plan y tests de `stamp`/`stampScanner`; US-13.7 añade el del aviso |

## 6. Decisiones Tomadas y Descartadas

- **Sí:** el cuestionario sustituye a la Micro-Trivia de la Spec 04. Dos mecanismos de preguntas por stand confundirían.
- **No:** mantener la trivia después del sello.
- **No:** XP por superar el reto. El sello ya da 100 XP.
- **Sí:** `stands.owner_id` como vínculo con el expositor. Ya existe en local, remoto y seed.
- **No:** tabla `stand_expositores` N:M. Sin caso de uso que pida varios expositores.
- **Sí:** el móvil decide si se supera el reto. Es la única forma de jugar sin red.
- **No:** RPC de validación en el servidor. Rompería el modo offline.
- **Sí:** salir a mitad cuenta como intento. Evita abandonar cuando va mal para no gastarlo.
- **Sí:** un error antes de `listo` no cuenta. Coherente con «Reintentar» de la Spec 13b.
- **Sí:** 3 intentos fijos (`MAX_INTENTOS_RETO`). Decidido en la Spec 13b.
- **No:** `max_intentos` configurable. El «límite configurado» de la issue #67 es esta constante.
- **Sí:** `STAMP_SUCCESS` con cualquier sello nuevo, con reto o sin él (US-13.7). Una sola vibración de «sello conseguido» en toda la app.
- **No:** vibración distinta para el reto superado.
- **Sí:** sin sello tras agotar los intentos, de forma definitiva.
- **No:** que el expositor conceda intentos extra, ni sellar igualmente.
- **Sí:** preguntas en `preguntas_json`. Una fila por reto se sincroniza de forma atómica, como `area_json` (Spec 12).
- **No:** tabla `reto_preguntas`.
- **Sí:** el reto se edita en cualquier fase. Permite corregir errores; los intentos no se reinician.
- **Sí:** pestaña «Mi stand» para el `EXHIBITOR`. Hoy el expositor tiene las pestañas de asistente y no tiene acceso al mapa en modo edición.
- **Sí:** la pestaña la ven todos los `EXHIBITOR`, tengan o no stand. `pestanasPorPerfil` solo conoce el perfil.
- **Sí:** límite de tiempo opcional por pregunta en el cuestionario.
- **No:** límite total del cuestionario.
- **Sí:** preguntas y opciones barajadas en cada intento. Dificulta copiar respuestas entre asistentes.
- **Sí:** `reto_intentos` se sube y no se baja. Deja datos en el servidor sin añadir bajada.
- **No:** bajar los intentos propios. Reinstalar la app reinicia los intentos; se acepta.
- **Sí:** el intento se crea como `ABANDONADO` al empezar. Cerrar la app a mitad también lo gasta.
- **Sí:** `minijuego_id` sin `CHECK` en el servidor. Un juego nuevo no obliga a migrar.

## 7. Riesgos Identificados

| Riesgo | Mitigación |
| --- | --- |
| Las respuestas correctas viajan al móvil (`preguntas_json` es legible por los miembros). | Se acepta: la validación es local por diseño. El barajado dificulta copiar. |
| Reinstalar la app o cambiar de móvil reinicia los intentos. | Se acepta. Los intentos quedan en el servidor por si una spec futura los baja. |
| El expositor cambia el reto mientras un asistente juega. | El intento usa la versión cargada al empezar. Los intentos no se reinician. |
| Un móvil con una versión antigua recibe un `minijuego_id` que no conoce. | `MinijuegoReto` muestra «no disponible» y no gasta intento (Spec 13b). |
| `user_stamps` aún no se sincroniza. | Resuelto por la Spec 12 (TASK-44, `0017_sellos_rls.sql`): los sellos se suben con `syncGamification`. |
| `reto_intentos` remoto no admite UPDATE y un intento a medias podría subirse antes de cerrarse. | Solo se suben filas con `en_curso = 0`, con `ON CONFLICT (id) DO NOTHING`. |

## Lo que **no** incluye esta spec

- Validación del reto en el servidor.
- Estadísticas de intentos.
- Intentos extra o reinicio de intentos.
- Bajada de intentos entre dispositivos.
- Varios expositores por stand.
- XP por superar el reto.
- Nuevos minijuegos.
