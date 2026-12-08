# Spec 10: Dominio del Pasaporte y Repositorio de Valoraciones

**Owner:** @Samu
**Rama:** `Samu`
**Issue:** TASK-23 (#32) · Prioridad Alta · 3 puntos
**Estado:** 📝 Implementado

> **Nota (Spec 17, 2026-12-08):** el sello, el reto y las valoraciones ya no dan XP, y la app no muestra XP. Se mantienen el ranking de stands y la insignia «Crítico de stands».
**Depende de:** TASK-15 (#24, migración nº 8 de SQLite, ya en `main`), TASK-09, Spec 04 (gamificación y pasaporte) y Spec 09a (UI del pasaporte)
**Desbloquea:** T025 (`submitRating`) y T031 (`usePassport`) de `specs/004-gamification-passport/tasks.md`
**Fecha:** 2026-12-01
**Objetivo:** Calcular en TS puro el progreso real del pasaporte de un asistente y guardar sus valoraciones de estands sellados en SQLite.

## 1. Descripción Funcional

El pasaporte necesita saber, para un asistente y un evento, qué estands ha sellado y cuáles le faltan. También necesita su progreso y si ha desbloqueado la recompensa.

La recompensa es la tirada de ruleta de la Spec 04 (US-04.3): una cada `spinEveryN` sellos, 3 por defecto. Esta spec solo calcula cuántas tiradas ha ganado. No gira la ruleta.

El asistente puede valorar de 1 a 5 estrellas un estand que ya ha sellado. Solo una vez por estand: la valoración es inmutable (Spec 04, US-04.1). Valorar sin sello, valorar dos veces o dar una nota fuera de 1..5 lanza un error de dominio y no guarda nada.

La valoración se guarda primero en SQLite con un UUID v4 y marcada como pendiente de subir. La subida a Supabase ya la cubre el patrón de sincronización de la Spec 04.

La issue #32 es la única fuente de alcance. Si una tarea de `tasks.md` de la Spec 04 coincide con ella, prevalece la issue.

## 2. Alcance

**Incluido:**

- Reglas de valoración en TS puro: nota válida (entero 1..5), sello previo obligatorio y una sola valoración por estand.
- Cálculo del pasaporte en TS puro: estands sellados, pendientes (sin sello) y sellados sin valorar, progreso, recompensas ganadas y recompensa desbloqueada.
- `RatingRepository` sobre `stand_ratings`: valorar, leer una valoración y listar las de un asistente en un evento.
- `GamificationRepository` delega en `RatingRepository` sus métodos de valoración.
- Tests de dominio y un test de integración del repositorio con `node:sqlite`.

**Fuera de alcance (specs o tareas futuras):**

- +25 XP por valorar (transacción `RATING`) y evento `StandRatingSubmitted` (T025, `submitRating`).
- Insignia `EXPERT_CRITIC` (US-04.4, T059).
- Girar la ruleta, crear `roulette_spins` y leer `gamification_config` (US-04.3). Aquí `spinEveryN` llega como parámetro.
- Adaptador a `PassportViewData`, hook `usePassport` y sección «Pendientes de valorar» en la UI (T031).
- Subida de valoraciones a Supabase y cambios en `supabase/migrations/`.
- Cambios de esquema local.

## 3. Modelo de Datos

Esta spec no crea tablas ni migraciones. Usa `stand_ratings` y `user_stamps` de la migración nº 4 de `app-eventos/src/database/initializeDatabase.ts`.

### Cómo se cumple el criterio de la issue sobre el esquema

La issue pide guardar con `sync_status = 'pending'` y `score` entre 1 y 5. Son nombres de la tabla antigua `ratings`. TASK-15 (migración nº 8) le añadió `sync_status`, pero la Spec 04 sustituye `ratings` por `stand_ratings`. El ranking, el dashboard (T033) y la sincronización de gamificación leen `stand_ratings`.

| Issue | `stand_ratings` |
| --- | --- |
| `score` entre 1 y 5 | `stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5)` |
| `sync_status = 'pending'` | `synced = 0` (las tablas de gamificación usan `synced`, `SyncableGamificationTable`) |
| UUID v4 | `id` generado con `cryptoIds.uuid()` (`src/lib/systemAdapters.ts`) |
| Una o varias por estand | `UNIQUE (user_id, stand_id)`: una sola, inmutable (Spec 04, US-04.1) |

En el dominio el valor se llama `score` y es de tipo `StarRating` (`1 | 2 | 3 | 4 | 5`, `src/domain/gamification/events.ts`). Al escribir en SQLite se guarda en `stars`.

### `app-eventos/src/domain/gamification/rating.ts` (sin React Native ni Expo)

```ts
export type RatingErrorCode = 'SCORE_OUT_OF_RANGE' | 'STAND_NOT_STAMPED' | 'ALREADY_RATED';

export class RatingError extends Error {
  readonly code: RatingErrorCode;
}

export function validateStars(score: number): score is StarRating; // entero 1..5

export function assertCanRate(input: {
  score: number;
  stamp: PassportStamp | null;
  existingRating: StandRating | null;
}): asserts input is { score: StarRating; stamp: PassportStamp; existingRating: null };
```

Orden de comprobación: `SCORE_OUT_OF_RANGE`, después `STAND_NOT_STAMPED` y por último `ALREADY_RATED`. Los mensajes del error van en español. Sigue el patrón de `AccessSequenceError` (`src/domain/b2b/accessLog.ts`).

### `app-eventos/src/domain/gamification/passport.ts` (sin React Native ni Expo)

```ts
export interface PassportInput {
  eventoId: UUID;
  stands: readonly GamificationStand[];   // estands del evento (src/domain/gamification/ports.ts)
  stamps: readonly PassportStamp[];       // sellos del asistente
  ratings: readonly StandRating[];        // valoraciones del asistente
  spinEveryN?: number;                    // por defecto DEFAULT_SPIN_EVERY_N_STAMPS (3)
}

export interface PassportSummary {
  sellados: GamificationStand[];          // con sello, en el orden de `stands`
  pendientes: GamificationStand[];        // sin sello
  sinValorar: GamificationStand[];        // sellados sin valoración
  progreso: ProgresoPasaporte;            // de passportView.ts (Spec 09a)
  recompensasGanadas: number;             // Math.floor(conseguidos / spinEveryN)
  recompensaDesbloqueada: boolean;        // recompensasGanadas > 0
}

export function computePassport(input: PassportInput): PassportSummary;
```

Reglas:

- Solo cuentan los estands con `evento_id = eventoId`. Se ignoran los sellos y las valoraciones de estands de otro evento.
- Un sello duplicado del mismo estand cuenta una vez.
- `spinEveryN` debe ser un entero ≥ 1. Si no lo es, `computePassport` lanza un `RangeError`.
- `progreso.total` es el número de estands del evento. Con 0 estands, el porcentaje es 0.

Para reutilizar el cálculo de la Spec 09a sin duplicarlo, `passportView.ts` extrae `progresoDesdeConteo(conseguidos, total): ProgresoPasaporte`. `calcularProgreso` pasa a llamarla y su comportamiento no cambia.

### `app-eventos/src/database/RatingRepository.ts`

```ts
export class RatingRepository {
  constructor(database: SQLiteDatabase, ids?: IdGeneratorPort, clock?: ClockPort);
  rateStand(input: { userId: UUID; standId: UUID; score: number }): Promise<StandRating>;
  getRating(userId: UUID, standId: UUID): Promise<StandRating | null>;
  insertRating(rating: StandRating): Promise<void>;
  listRatings(userId: UUID, eventoId: UUID): Promise<StandRating[]>;
}
```

- Solo `import type` de `expo-sqlite`, para que los tests lo ejecuten con Node.
- `ids` y `clock` tienen por defecto `cryptoIds` y `systemClock` (`src/lib/systemAdapters.ts`).
- `rateStand` lee el sello de `user_stamps` y la valoración previa de `stand_ratings`. Después llama a `assertCanRate` e inserta con `synced = 0`. Devuelve la valoración guardada.
- Si dos llamadas compiten y el `UNIQUE (user_id, stand_id)` salta, `rateStand` lo traduce a `RatingError('ALREADY_RATED')`.

## 4. Plan de Implementación

Todas las rutas son relativas a `app-eventos/`. Cada paso deja `npm run test:domain` en verde.

0. **Traer `main` a `Samu`.** La rama `Samu` no tiene la migración nº 8 de TASK-15 (PR #68). Hay que integrarla antes de empezar y resolver los conflictos de `initializeDatabase.ts`.
1. **Tests de dominio en rojo.** Crear `tests/gamificationPassport.test.mjs` con los casos de la sección 5 para `validateStars`, `assertCanRate` y `computePassport`.
2. **Reglas de valoración.** Crear `src/domain/gamification/rating.ts` con `RatingError`, `validateStars` y `assertCanRate`. Pasan los tests de valoración.
3. **Progreso reutilizable.** Extraer `progresoDesdeConteo` en `src/domain/gamification/passportView.ts` y hacer que `calcularProgreso` la use. `tests/passportView.test.mjs` sigue en verde sin cambios.
4. **Cálculo del pasaporte.** Crear `src/domain/gamification/passport.ts` con `computePassport`. Pasan los tests del pasaporte.
5. **Test de integración en rojo.** Crear `tests/ratingRepository.test.mjs` con `tests/sqliteHarness.mjs`: inicializa la BD, inserta un estand y un sello, y prueba `rateStand`.
6. **Repositorio.** Crear `src/database/RatingRepository.ts` con `rateStand`, `getRating`, `insertRating` y `listRatings`. Pasa el test de integración.
7. **Delegación.** `GamificationRepository` crea un `RatingRepository` con su misma `database`. Sus métodos `getRating`, `insertRating` y `listRatings` delegan en él. `GamificationRepositoryPort` no cambia. `tests/gamificationFoundation.test.mjs` sigue en verde.

## 5. Historias de Usuario

### [US-10.1] Progreso real del pasaporte (TASK-23)
- **Como** Analista de Gamificación
- **Quiero** calcular sin React Native qué estands ha sellado un asistente, cuáles le faltan y si ha ganado la recompensa
- **Para** que la pantalla del pasaporte muestre el progreso real del jugador

**Criterios de Aceptación (Definition of Done):**
- [x] `passport.ts` y `rating.ts` no importan `react-native`, `expo` ni nada de `src/database/`.
- [x] Con 0 estands, `computePassport` devuelve `progreso = { conseguidos: 0, total: 0, porcentaje: 0 }` y `recompensaDesbloqueada = false`.
- [x] Con 8 estands y 3 sellados, devuelve 3 `sellados`, 5 `pendientes` y `porcentaje = 38`.
- [x] Un sello de un estand de otro evento no cuenta en `sellados` ni en `progreso`.
- [x] Con `spinEveryN` por defecto: 2 sellos dan `recompensasGanadas = 0` y `recompensaDesbloqueada = false`; 3 sellos dan 1 y `true`; 6 sellos dan 2.
- [x] Con `spinEveryN = 2` y 5 sellos, `recompensasGanadas = 2`.
- [x] `spinEveryN = 0` lanza `RangeError`.
- [x] Con 3 sellados y 1 valorado, `sinValorar` tiene los 2 estands sellados sin valoración.
- [x] `calcularProgreso` devuelve lo mismo que antes y `tests/passportView.test.mjs` pasa sin cambios.

### [US-10.2] Guardar valoraciones de estands sellados (TASK-23)
- **Como** asistente
- **Quiero** valorar de 1 a 5 estrellas un estand que ya he sellado
- **Para** dar mi opinión aunque no haya conexión

**Criterios de Aceptación (Definition of Done):**
- [x] `validateStars` acepta 1, 2, 3, 4 y 5, y rechaza 0, 6 y 3.5.
- [x] `assertCanRate` con nota fuera de rango lanza `RatingError` con `code = 'SCORE_OUT_OF_RANGE'`.
- [x] `assertCanRate` sin sello lanza `RatingError` con `code = 'STAND_NOT_STAMPED'`.
- [x] `assertCanRate` con valoración previa lanza `RatingError` con `code = 'ALREADY_RATED'`.
- [x] `rateStand` sobre un estand sellado guarda 1 fila en `stand_ratings` con `id` UUID v4, `stars` igual a la nota y `synced = 0`.
- [x] `rateStand` con nota 0 o 6 lanza `SCORE_OUT_OF_RANGE` y no inserta ninguna fila.
- [x] `rateStand` sin sello en `user_stamps` lanza `STAND_NOT_STAMPED` y no inserta ninguna fila.
- [x] Una segunda `rateStand` del mismo asistente y estand lanza `ALREADY_RATED` y deja 1 sola fila.
- [x] `listRatings(userId, eventoId)` devuelve solo las valoraciones de estands de ese evento.
- [x] `GamificationRepository.getRating`, `insertRating` y `listRatings` delegan en `RatingRepository` y no tienen SQL propio de valoraciones.
- [x] `RatingRepository.ts` solo importa tipos de `expo-sqlite` (`import type`).
- [x] Desde `app-eventos/` pasan `npm run lint`, `npx tsc --noEmit` y `npm run test:domain`.

## 6. Decisiones Tomadas y Descartadas

- **Sí:** la issue #32 es la única fuente de alcance. Las tareas T079–T083 y T020 de `tasks.md` se borraron porque se solapaban con ella.
- **Sí:** guardar en `stand_ratings`. Es la tabla de la Spec 04 y la que leen el ranking, el dashboard y la sincronización de gamificación.
- **No:** guardar en la tabla antigua `ratings`. TASK-15 le dio `sync_status` y `score`, lo que cumple la issue al pie de la letra. Pero las valoraciones quedarían repartidas en dos tablas.
- **No:** migración que añada `sync_status` y `score` a `stand_ratings`. Duplica `synced` y `stars`, y rompe el patrón del resto de tablas de gamificación.
- **Sí:** una valoración por asistente y estand, inmutable. Lo fija la Spec 04 y ya lo garantiza `UNIQUE (user_id, stand_id)`.
- **Sí:** error `ALREADY_RATED` al valorar dos veces. La UI puede avisar al asistente.
- **No:** ignorar en silencio con `INSERT OR IGNORE`. La UI no sabría que la nueva nota no se guardó.
- **Sí:** errores de dominio con un `code` tipado (`RatingError`). Sigue el patrón de `AccessSequenceError` y `AuthError`.
- **Sí:** `computePassport` devuelve también `sinValorar`. Es lo que necesita la pantalla para «permita valorar estands» y sale de los mismos datos.
- **No:** adaptador a `PassportViewData` en esta spec. Necesita el XP por sello de `xp_transactions` y es trabajo de T031.
- **Sí:** `spinEveryN` como parámetro con valor por defecto 3. El dominio no lee `gamification_config`. Lo hará quien llame (T031 o la ruleta).
- **Sí:** extraer `progresoDesdeConteo` en `passportView.ts`. Reutiliza el cálculo de la Spec 09a sin construir tarjetas falsas.
- **Sí:** `GamificationRepository` delega en `RatingRepository`. Un solo sitio con el SQL de valoraciones y el puerto no cambia.
- **No:** dos repositorios con SQL duplicado.
- **Sí:** el XP de valorar (+25) y el evento `StandRatingSubmitted` quedan para T025. La issue solo pide guardar la valoración.
- **Sí:** la estructura plana (`src/domain/gamification/`, `src/database/`), no `src/modules/gamification/`. Es donde vive el código actual (Spec 09a).

## 7. Riesgos Identificados

| Riesgo | Mitigación |
| --- | --- |
| `Samu` no tiene la migración nº 8 de TASK-15 | El paso 0 trae `main` antes de empezar. Esta spec no añade migraciones, así que no compite por el número. |
| El revisor espera `sync_status` y `score` literales | La tabla de equivalencias de la sección 3 justifica `synced = 0` y `stars`. |
| Dos `rateStand` simultáneas sobre el mismo estand | `UNIQUE (user_id, stand_id)` impide la segunda fila. El repositorio traduce el error a `ALREADY_RATED`. |
| Extraer `progresoDesdeConteo` cambia el progreso de la Spec 09a | `tests/passportView.test.mjs` debe seguir en verde sin cambios. |

## Lo que **no** incluye este spec

- XP por valorar, evento `StandRatingSubmitted` e insignia `EXPERT_CRITIC`.
- Girar la ruleta y leer `gamification_config`.
- Adaptador a `PassportViewData`, `usePassport` y UI de valoración.
- Sincronización con Supabase y cambios de esquema local o remoto.
