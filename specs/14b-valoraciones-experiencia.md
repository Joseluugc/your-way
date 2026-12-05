# Spec 14b: Experiencia de Valoración y Ranking de Stands

**Tarea:** TASK-57 (#91) — Spec 14b - Requisitos de la Experiencia de Valoración y el Ranking
**Owner:** @Joselu
**Rama:** `Joselu`
**Prioridad:** Alta · 2 puntos
**Estado:** 🔵 Aprobada
**Depende de:** Spec 04 (gamificación, XP e insignias), Spec 09a (UI del pasaporte), Spec 10 (reglas de valoración y `RatingRepository`), Spec 12 (fases del evento) y Spec 14a (modelo, RLS y sincronización de las valoraciones)
**Desbloquea:** TASK-53 (#87), TASK-54 (#88), TASK-55 (#89), TASK-56 (#90)
**Fecha:** 2026-12-04
**Objetivo:** Que el asistente valore desde el pasaporte los stands que ha sellado y el evento, gane la insignia «Crítico de stands» por niveles y vea el ranking de stands, y que el organizador vea en el Resumen el ranking y la valoración del evento, todo sin depender de la conexión.

> **Reparto con la Spec 14a:** aquí van la UI, las reglas de dominio, el XP, la insignia, el ranking y el Resumen. Las tablas, el RLS y la sincronización son de la 14a. Esta spec escribe en SQLite (`synced = 0`) y lee `ranking_cache`, `event_ratings` y `local_sync_state`, que rellena la 14a. No crea tablas ni migraciones: los códigos nuevos de `user_achievements` los añade la 14a.

## 1. Descripción Funcional

### Pasaporte con datos reales

Hoy `PassportScreen` muestra datos de prueba. Con esta spec lee de SQLite, mediante `usePassport`, los stands del evento activo y los sellos, valoraciones, XP e insignias del asistente. Encima de las tarjetas aparecen tres bloques:

- la insignia «Crítico de stands» con su progreso;
- «Stands mejor valorados»;
- «Valora el evento».

### Valorar un stand

`ValorarStandModal` muestra el nombre del stand, cinco estrellas y los botones «Enviar» y «Ahora no». Se abre:

- desde la tarjeta de un stand sellado y sin valorar del pasaporte (`sinValorar`, Spec 10);
- desde el escáner, justo después del sello. Eso lo integra la #31 (Hugo): esta spec entrega el modal y el caso de uso.

Al enviar, el caso de uso `submitStandRating`, en una sola transacción:

1. Guarda la valoración con `RatingRepository.rateStand`.
2. Suma +25 XP (`RATING`, Spec 04).
3. Comprueba si se alcanza un nivel nuevo de la insignia.

Después publica `StandRatingSubmitted` y pide una sincronización (14a). La valoración es inmutable: una vez enviada, la tarjeta muestra las estrellas y no se puede volver a valorar. Si el dominio lanza `RatingError`, el modal muestra su mensaje como texto y no guarda nada.

### Insignia «Crítico de stands»

Sustituye a `EXPERT_CRITIC` (Spec 04, US-04.4). Es visible desde el principio, con su progreso, y tiene tres niveles según el porcentaje de stands activos del evento que el asistente ha valorado:

| Nivel | Código | Se consigue al valorar |
| --- | --- | --- |
| Bronce | `CRITICO_BRONCE` | el 25 % de los stands |
| Plata | `CRITICO_PLATA` | el 50 % |
| Oro | `CRITICO_ORO` | el 100 % (todos) |

- Un nivel se alcanza cuando `valorados × 100 ≥ umbral × total`, con `total ≥ 1`. Sin stands no hay insignia.
- Si una valoración supera varios umbrales a la vez (por ejemplo, en un evento de un solo stand), se consiguen todos esos niveles.
- Cada nivel se consigue una vez y no se pierde. Si se añaden stands, el porcentaje mostrado baja, pero los niveles conseguidos se mantienen.
- La insignia no da XP.
- Al conseguir un nivel se publica `HapticFeedbackRequested { kind: 'ACHIEVEMENT_UNLOCKED' }`.

El bloque del pasaporte muestra, por ejemplo, «Crítico de stands · Bronce · 3 de 8 valorados · Plata al valorar 1 más».

### Ranking de stands

En el pasaporte, «Stands mejor valorados» muestra los 3 primeros, con posición, nombre, media en estrellas y número de valoraciones, y un botón «Ver todos» que abre la lista completa en un modal. Al pie aparece «Actualizado a las HH:MM» o «Sin sincronizar». Lo ven los `ATTENDEE`, `VIP` y `EXHIBITOR` del evento; el `STAFF` y el `ADMIN` lo ven en el Resumen.

El orden lo calcula `rankStands` con la media bayesiana de la Spec 04:

- La puntuación es `(v·R + 5·C) / (v + 5)`, donde `v` es el número de valoraciones del stand, `R` su media y `C` la media de todas las valoraciones del evento.
- Desempate: más valoraciones primero y, después, por nombre sin distinguir mayúsculas.
- Las posiciones son consecutivas.
- Los stands borrados no aparecen.

`SqliteRankingProjection` (implementación de `IRankingProjectionPort`) parte de `ranking_cache`. A eso suma las valoraciones propias aún sin subir (`stand_ratings.synced = 0`), de modo que el asistente ve su aportación al momento, y recalcula `C` y el orden. Nunca accede a la red.

### Valorar el evento

`ValorarEventoModal` tiene cinco estrellas, un comentario opcional (contador «N/500») y «Enviar».

- **Quién puede:** solo los `ATTENDEE`, `VIP` y `EXHIBITOR`.
- **Desde dónde:** mientras el evento está abierto, desde el bloque «Valora el evento» del pasaporte. Tras finalizarse, desde el aviso descrito abajo.
- **Reglas:** viven en `domain/gamification/eventRating.ts`. Exige un entero de 1 a 5 y una sola valoración por persona y evento, inmutable. El comentario se recorta y, si queda vacío, se guarda como `NULL`; no puede superar 500 caracteres.
- **Persistencia:** se guarda en `event_ratings` local con `synced = 0` y no da XP.
- **Después de enviar:** el bloque muestra la valoración enviada en lugar del formulario.

**Aviso al finalizar.** Cuando el móvil relee el perfil y el asistente pierde su evento sin haberlo abandonado él (la finalización llega desde el servidor), se guarda `yourway:valorar-evento = { eventoId, titulo }` en el `localStorage` de expo-sqlite, solo si:

- su rol en el evento era `ATTENDEE`, `VIP` o `EXHIBITOR`;
- no tiene ya una valoración de ese evento en local.

Al entrar en `unirse`, un aviso ofrece «Valora [título]». Tanto «Enviar» como «Ahora no» borran la clave, así que el aviso aparece una sola vez. La 14a ya acepta en el servidor a quien era miembro al finalizar.

### Resumen del organizador

En el Resumen (`OrganizerDashboardScreen`):

- **Ranking:** la lista de stands deja de leer la tabla antigua `ratings` y pasa a usar `IRankingProjectionPort` (posición, nombre, media y número de valoraciones). La ven el `ADMIN` organizador y el `STAFF`.
- **«Valoración del evento»:** solo la ve el `ADMIN` organizador, porque solo él baja las `event_ratings` (14a). Muestra la media con un decimal, el número de valoraciones y los comentarios, del más reciente al más antiguo.
- **Sin conexión:** se muestra lo último guardado, con «Actualizado a las HH:MM».

## 2. Alcance

**Incluido:**

- `usePassport` y `toPassportViewData` (T031 y T080 de la Spec 04): el pasaporte lee SQLite; el mock queda solo para los tests.
- `ValorarStandModal` y el caso de uso `submitStandRating`: valoración, +25 XP, `StandRatingSubmitted` y la insignia.
- Insignia «Crítico de stands» (`domain/gamification/criticoStands.ts`) y su bloque en el pasaporte. Se sustituye `EXPERT_CRITIC` en el dominio y en la Spec 04.
- `rankStands` y `bayesianScore` (`domain/gamification/ranking.ts`, T064), `SqliteRankingProjection` (T065) y el bloque «Stands mejor valorados» con su modal completo.
- Reglas de la valoración del evento (`domain/gamification/eventRating.ts`), `ValorarEventoModal`, el bloque del pasaporte y el aviso tras finalizar.
- Componente compartido `SelectorEstrellas`.
- Ranking y «Valoración del evento» en el Resumen; `OrganizerDashboardRepository` deja de leer `ratings`.
- Exponer desde `GamificationProvider` los casos de uso y el puerto de ranking.
- Tests de dominio, de repositorio y de pantallas.

**Fuera de alcance:**

- Tablas, migraciones, RLS y sincronización (Spec 14a).
- Abrir el modal desde el escáner tras el sello: se añade como criterio a la #31.
- El marcador de facciones y la pestaña `ranking` de T067.
- Editar o borrar valoraciones, y responder o moderar comentarios.
- Avisar al usuario de una valoración descartada por el servidor (la 14a solo la registra en consola).
- `EARLY_BIRD`, `SPEEDRUNNER`, la trivia, la ruleta y los logros configurables (Spec 12).
- La barra de progreso de premios de la Spec 12 (TASK-43, #61). Se apoyará en el `usePassport` de esta spec.

## 3. Modelo de Datos

Esta spec no crea tablas ni migraciones. Usa:

| Dato | Uso |
| --- | --- |
| `stand_ratings` (local) | Escribe con `rateStand` (`synced = 0`); lee las propias. |
| `event_ratings` (local, 14a) | Escribe la propia (`synced = 0`); el Resumen lee las del evento (`synced = 1`, bajadas por el organizador). |
| `xp_transactions` | +25 `RATING` por valoración de stand, con `reference_id` = id de la valoración. |
| `user_achievements` | `CRITICO_BRONCE`, `CRITICO_PLATA` y `CRITICO_ORO`, con `synced = 0` (el `CHECK` lo amplía la 14a). |
| `ranking_cache` + `local_sync_state` (14a) | Base de `SqliteRankingProjection` y hora de actualización. |
| `localStorage` `yourway:valorar-evento` | `{ eventoId: string; titulo: string }` del aviso tras finalizar. |

### Dominio (`src/domain/gamification/`, sin React Native ni Expo)

```ts
// types.ts — EXPERT_CRITIC ya no se genera (se lee solo en filas históricas)
export type AchievementCode =
  | 'EARLY_BIRD' | 'SPEEDRUNNER'
  | 'CRITICO_BRONCE' | 'CRITICO_PLATA' | 'CRITICO_ORO';
// ACHIEVEMENT_XP solo para EARLY_BIRD y SPEEDRUNNER: los CRITICO_* no generan xp_transactions.

// criticoStands.ts
export type NivelCritico = 'BRONCE' | 'PLATA' | 'ORO';
export const UMBRALES_CRITICO: Readonly<Record<NivelCritico, number>>; // 25, 50, 100
export interface ProgresoCritico {
  valorados: number;            // stands activos del evento valorados
  total: number;                // stands activos del evento
  nivelActual: NivelCritico | null;
  siguiente: { nivel: NivelCritico; faltan: number } | null; // null con oro o sin stands
}
export function progresoCritico(valorados: number, total: number, conseguidos: readonly NivelCritico[]): ProgresoCritico;
/** Niveles alcanzados por el porcentaje que aún no están en `conseguidos`. */
export function nivelesNuevos(valorados: number, total: number, conseguidos: readonly NivelCritico[]): NivelCritico[];

// eventRating.ts
export type EventRatingErrorCode =
  'SCORE_OUT_OF_RANGE' | 'COMMENT_TOO_LONG' | 'ROLE_NOT_ALLOWED' | 'ALREADY_RATED';
export class EventRatingError extends Error { readonly code: EventRatingErrorCode; }
/** Recorta el comentario; '' → null. Cuenta caracteres con [...texto].length. */
export function normalizarComentario(texto: string | null): string | null;
export function assertCanRateEvent(input: {
  score: number; comment: string | null; rol: RolEvento; existing: EventRating | null;
}): void;

// ranking.ts (T064)
export const BAYESIAN_M = 5;
export function bayesianScore(v: number, r: number | null, c: number): number;
export function rankStands(entries: readonly RankingInput[]): StandRankingEntry[];

// valoracionPendiente.ts — aviso tras finalizar
export function debeOfrecerValorarEvento(input: {
  previo: PerfilActivo | null; nuevo: PerfilActivo; abandonoPropio: boolean; yaValorado: boolean;
}): boolean;
```

`EventRating` es el tipo definido en la 14a (`ports.ts`). `GamificationRepositoryPort` gana los métodos que falten para leer los stands activos del evento, las insignias del asistente, insertar una `UserAchievement` (`INSERT OR IGNORE`) e insertar y leer la `EventRating` propia.

## 4. Plan de Implementación

Cada paso deja el sistema funcionando y con `npm run test:domain`, `npx tsc --noEmit`, `npm run lint` y `npm test` en verde.

1. **Dominio de la insignia y del ranking (TASK-53 y TASK-54).**
   - Crear `criticoStands.ts` y `ranking.ts` con sus tests en `tests/`. Para la insignia: umbrales, varios niveles de golpe, sin stands, y niveles que no se pierden al crecer el total. Para el ranking: `v = 0`, desempates y posiciones consecutivas.
   - Actualizar `AchievementCode` y `ACHIEVEMENT_XP`, y la US-04.4 de la Spec 04.
2. **Caso de uso `submitStandRating` (TASK-53).**
   - Transacción con la valoración, el XP `RATING` y los niveles nuevos; después, los eventos `StandRatingSubmitted` y `HapticFeedbackRequested`.
   - Exponerlo desde `GamificationProvider`; al terminar pide la sincronización de la 14a.
   - Test de integración con `node:sqlite`.
3. **Pasaporte con datos reales (TASK-53).**
   - Crear `usePassport` y `toPassportViewData`.
   - `PassportScreen` deja el mock y el selector de escenarios; el mock queda en los tests.
   - Añadir el bloque de la insignia.
4. **`SelectorEstrellas` y `ValorarStandModal` (TASK-53).** Abrirlo desde las tarjetas selladas sin valorar; tests de pantalla.
5. **`SqliteRankingProjection` (TASK-54).** Crearlo en `src/database/`: lee `ranking_cache`, suma las `stand_ratings` propias con `synced = 0` y recalcula con `rankStands`; la hora sale de `local_sync_state`. Test de contrato frente a `contracts/ranking-projection-port.md`.
6. **Bloque «Stands mejor valorados» (TASK-54).** Top 3 y modal completo en el pasaporte, con la hora de actualización.
7. **Valorar el evento (TASK-55).** `eventRating.ts` con tests, `ValorarEventoModal` y el bloque del pasaporte.
8. **Aviso tras finalizar (TASK-55).**
   - `valoracionPendiente.ts` con tests.
   - Guardar la clave desde `AuthProvider` al releer el perfil, distinguiéndolo de `abandonar`.
   - Mostrar el aviso en `UnirseEventoScreen`.
9. **Resumen del organizador (TASK-56).**
   - `OrganizerDashboardRepository` deja de leer `ratings`.
   - El Resumen usa `IRankingProjectionPort` y añade «Valoración del evento» para el `ADMIN` organizador.
   - Tests del repositorio y de la pantalla.

## 5. Historias de Usuario

### [US-14b.1] Pasaporte con mis datos reales (TASK-53)
- **Como** asistente
- **Quiero** que el pasaporte muestre mis sellos, valoraciones y XP reales
- **Para** saber qué me falta por visitar y valorar

**Criterios de Aceptación (Definition of Done):**
- [x] `PassportScreen` lee de SQLite mediante `usePassport`; ya no usa el mock ni muestra el selector de escenarios.
- [x] Hay una tarjeta por stand activo del evento: bloqueada sin sello y desbloqueada con sello, mostrando la fecha, la XP y las estrellas o «Sin valorar».
- [x] El total de XP es la suma de `xp_transactions` del asistente en el evento.
- [x] Tras valorar, la tarjeta y el total se actualizan sin reiniciar la app.
- [ ] Funciona en modo avión.

### [US-14b.2] Valorar un stand que he sellado (TASK-53)
- **Como** asistente
- **Quiero** valorar de 1 a 5 estrellas un stand en el que tengo sello
- **Para** dar mi opinión y ayudar a que se vean los mejores

**Criterios de Aceptación (Definition of Done):**
- [x] Tocar una tarjeta sellada y sin valorar abre `ValorarStandModal`; «Ahora no» lo cierra sin guardar nada.
- [x] Al enviar se crean una fila en `stand_ratings` y una `xp_transactions` `RATING` de 25 (ambas con `synced = 0`), se publica `StandRatingSubmitted` y se pide la sincronización.
- [x] Sin estrella elegida, «Enviar» está desactivado.
- [x] Ante un `RatingError` el modal muestra su mensaje como texto y no crea filas.
- [x] Una tarjeta ya valorada abre la ficha de solo lectura (`PassportStampDetailModal`), no el modal de valorar.
- [x] El modal y `submitStandRating` se exportan para que la #31 los use tras el sello.

### [US-14b.3] Insignia «Crítico de stands» (TASK-53)
- **Como** asistente
- **Quiero** ganar bronce, plata y oro al valorar stands
- **Para** tener un motivo para valorarlos todos

**Criterios de Aceptación (Definition of Done):**
- [x] El pasaporte muestra siempre la insignia con el nivel actual (o «Sin nivel»), «N de M valorados» y cuántos faltan para el siguiente nivel.
- [x] Con 8 stands:
  - la 2.ª valoración da bronce;
  - la 4.ª, plata;
  - la 8.ª, oro.
- [x] Con 1 stand, su valoración da los tres niveles.
- [x] Cada nivel crea una sola fila en `user_achievements` (`synced = 0`), no crea `xp_transactions` y publica `HapticFeedbackRequested` `ACHIEVEMENT_UNLOCKED`.
- [x] Si se añade un stand después de conseguir oro, el oro se mantiene y el progreso pasa a «8 de 9».
- [ ] El dominio ya no genera `EXPERT_CRITIC` y la Spec 04 está actualizada.

### [US-14b.4] Ranking de stands en el pasaporte (TASK-54)
- **Como** asistente
- **Quiero** ver los stands mejor valorados del evento
- **Para** descubrir los más populares

**Criterios de Aceptación (Definition of Done):**
- [x] «Stands mejor valorados» muestra los 3 primeros, con posición, nombre, media y número de valoraciones; «Ver todos» abre la lista completa.
- [x] El orden sigue la media bayesiana con `m = 5`, con desempate por número de valoraciones y, después, por nombre sin distinguir mayúsculas. Un stand sin valoraciones muestra «—» como media.
- [x] Una valoración propia aún sin subir cuenta en el ranking al momento.
- [x] El pie muestra «Actualizado a las HH:MM» con la hora de `local_sync_state`, o «Sin sincronizar» si nunca se ha bajado.
- [x] Los stands borrados no aparecen y `SqliteRankingProjection` nunca accede a la red.

### [US-14b.5] Valorar el evento (TASK-55)
- **Como** asistente
- **Quiero** valorar el evento y dejar un comentario
- **Para** que el organizador sepa qué mejorar

**Criterios de Aceptación (Definition of Done):**
- [x] Con el evento abierto, el pasaporte de un `ATTENDEE`, `VIP` o `EXHIBITOR` muestra «Valora el evento»; el `STAFF` y el `ADMIN` no lo ven.
- [x] Se guarda en `event_ratings` local con `synced = 0` y sin XP. Después, el bloque muestra las estrellas y el comentario enviados, y no deja volver a valorar.
- [x] Un comentario de solo espacios se guarda como `NULL`. Con 501 caracteres no se puede enviar y se avisa con texto.
- [x] `eventRating.ts` tiene tests para cada código de `EventRatingError`.
- [x] Al llegar la finalización desde el servidor, un asistente que no ha valorado ve una sola vez en `unirse` el aviso «Valora [título]», que abre `ValorarEventoModal`.
- [ ] Quien abandonó el evento por su cuenta, o ya lo valoró, no ve el aviso.

### [US-14b.6] Valoraciones en el Resumen (TASK-56)
- **Como** organizador
- **Quiero** ver el ranking de stands y la valoración del evento
- **Para** medir la satisfacción de los asistentes

**Criterios de Aceptación (Definition of Done):**
- [ ] `OrganizerDashboardRepository` ya no consulta la tabla `ratings`.
- [ ] La lista de stands del Resumen usa `IRankingProjectionPort` y muestra posición, media y número de valoraciones; la ven el `ADMIN` organizador y el `STAFF`.
- [ ] «Valoración del evento» muestra la media con un decimal, el número de valoraciones y los comentarios del más reciente al más antiguo, y solo la ve el `ADMIN` organizador.
- [ ] Sin valoraciones muestra «Aún no hay valoraciones».
- [ ] Sin conexión muestra los últimos datos con «Actualizado a las HH:MM».

### [US-14b.7] Accesibilidad de las valoraciones (TASK-53, TASK-54, TASK-55)
**Criterios de Aceptación (Definition of Done):**
- [x] Cada estrella de `SelectorEstrellas` es un botón de al menos 44 pt, con `accessibilityLabel` «N estrellas» y `accessibilityState.selected`. Con lector de pantalla se elige igual que tocando.
- [x] La nota elegida se anuncia con texto («4 de 5 estrellas»); las estrellas nunca son la única pista visual.
- [ ] El contador «N/500» es visible y se anuncia; los errores se muestran con texto y no solo con color.
- [x] Los niveles de la insignia se nombran con texto (Bronce, Plata, Oro), no solo con su color.

## 6. Decisiones Tomadas y Descartadas

- **Sí:** se mantienen los +25 XP por valorar un stand (Spec 04). La XP no se ha eliminado del proyecto; la Spec 12 solo quitó las bonificaciones por sala.
- **No:** quitar la XP de valorar, ni toda la XP del proyecto.
- **Sí:** la insignia «Crítico de stands», con bronce al 25 %, plata al 50 % y oro al 100 % de los stands valorados. El porcentaje se adapta a eventos grandes y pequeños.
- **No:** niveles con números fijos (3, 5, todos): en eventos pequeños, plata y oro coincidirían.
- **Sí:** sustituye a `EXPERT_CRITIC`. Dos insignias premiarían lo mismo.
- **Sí:** la insignia es visible con su progreso desde el principio. Anima a valorar, que es lo que alimenta el ranking.
- **No:** ocultarla («???») como las demás insignias de la Spec 04.
- **Sí:** la insignia no da XP. Es reconocimiento; la XP ya llega por cada valoración.
- **Sí:** los niveles no se pierden al añadirse stands. Las insignias son inmutables.
- **No:** recalcular y retirar niveles.
- **Sí:** valorar el evento no da XP, para no premiar notas hechas solo por puntos.
- **Sí:** se valora con un modal reutilizable desde el pasaporte y desde el escáner. Es un gesto de un toque.
- **No:** una pantalla propia.
- **Sí:** el escáner (#31) abre el modal tras el sello. Raúl no queda bloqueado por Hugo.
- **Sí:** `usePassport` entra en esta spec. El pasaporte es el único punto de entrada que existe y aún usaba un mock.
- **Sí:** el mock deja la pantalla y queda solo en los tests.
- **Sí:** el ranking es una sección del pasaporte (top 3 y «Ver todos»). No añade una pestaña.
- **No:** la pestaña `ranking` de T067, ni mostrar el ranking solo en el mapa.
- **Sí:** el evento se valora mientras está abierto y con un aviso único tras finalizar. El aviso cubre a quien quiere opinar al final.
- **Sí:** el aviso no aparece si el asistente abandonó por su cuenta. No era miembro al finalizar y la 14a rechazaría la valoración.
- **Sí:** la «Valoración del evento» del Resumen solo la ve el `ADMIN` organizador. Solo él baja las `event_ratings` (14a) y los comentarios son para quien organiza.
- **Sí:** `SqliteRankingProjection` vive en esta spec. El orden del ranking es de la 14b; la 14a solo rellena `ranking_cache`.

## 7. Riesgos Identificados

- **Sin escáner no hay sellos:** hasta que la #31 esté hecha, solo hay sellos de la demo o de tests, y la valoración no se puede probar de punta a punta en un dispositivo.
- **TASK-53 es grande:** incluye `usePassport`, el modal, `submitStandRating` y la insignia. Si se alarga, conviene separar `usePassport` en otra tarea.
- **Coordinación con TASK-43 (#61):** el progreso de premios de la Spec 12 se pintará en el mismo pasaporte. Debe usar el `usePassport` de esta spec, no crear otro.
- **Detección de la finalización:** el aviso depende de distinguir, al releer el perfil, una finalización de un abandono. Si el `STAFF` expulsa a un asistente, también parecerá una finalización. El aviso saldría y la 14a descartaría la valoración, que solo queda registrada en consola.
- **`stamp_count` a 0:** hasta que se suban los sellos no se debe mostrar ni usar para ordenar (14a).

## Lo que **no** incluye esta spec

- Tablas, migraciones, RLS ni sincronización (Spec 14a).
- La integración del modal en el escáner (#31).
- El marcador de facciones, la pestaña `ranking`, la trivia, la ruleta ni las demás insignias.
- Editar, borrar o moderar valoraciones.
