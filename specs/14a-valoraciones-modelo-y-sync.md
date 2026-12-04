# Spec 14a: Modelo, RLS y Sincronización de las Valoraciones

**Tarea:** TASK-50 (#84) — Spec 14a - Requisitos del Modelo y la Sincronización de Valoraciones
**Owner:** @Joselu
**Rama:** `Joselu`
**Prioridad:** Alta · 2 puntos
**Estado:** 🔵 Aprobado
**Depende de:** Spec 04 (gamificación; diseño en `specs/004-gamification-passport/`), Spec 09b (roles en `evento_miembros`), Spec 10 (reglas de valoración y `RatingRepository`) y Spec 12 (fases del evento y borrado de stands)
**Desbloquea:** TASK-51 (#85), TASK-52 (#86), TASK-57 (#91, Spec 14b)
**Fecha:** 2026-12-04
**Objetivo:** Que las valoraciones de stands y del evento hechas en el móvil lleguen a Supabase sin que nadie pueda valorar en nombre de otro, y que cada miembro reciba la media de cada stand y el organizador las valoraciones de su evento, también sin conexión.

> **Reparto con la Spec 14b:** esta spec define las tablas, el RLS, la sincronización y los datos que quedan en SQLite. La 14b (Raúl) define la UI, el XP, las reglas de dominio de la valoración del evento, el orden del ranking y la implementación de `IRankingProjectionPort`. La 14b no toca tablas remotas ni la sincronización; esta no toca pantallas.

## 1. Descripción Funcional

Hoy un asistente puede valorar un stand en SQLite (Spec 10), pero la valoración nunca sale del móvil: no hay sincronización de gamificación. En Supabase, `stand_ratings` acepta cualquier inserción (`WITH CHECK (true)`) y cualquiera lee todas las filas (`USING (true)`).

Con esta spec:

- **Dos tipos de valoración**, ambas inmutables (no se editan ni se borran) y de 1 a 5 estrellas:
  - **De stand** (`stand_ratings`, ya existe): una por persona y stand.
  - **Del evento** (`event_ratings`, nueva): una por persona y evento, con un comentario opcional de 500 caracteres como máximo.
- **Quién puede valorar en el servidor:** un `ATTENDEE`, `VIP` o `EXHIBITOR` del evento abierto que sea miembro activo **o lo fuera cuando se finalizó el evento**. Así, lo valorado sin conexión se acepta aunque se suba después de `finalizar_evento`, que da de baja a todos los miembros. El sello previo lo comprueba solo el dominio en el móvil (Spec 10).
- **Quién lee qué:** cada persona lee solo sus valoraciones. La media de cada stand la sirve la RPC `ranking_stands` a los miembros activos y al organizador, sin exponer quién votó qué. El `ADMIN` organizador lee todas las valoraciones del evento, con sus comentarios.
- **Sincronización (`syncGamification`):** se lanza desde `GamificationProvider` al montar, al recuperar la red y tras cada valoración si hay red. Sube las valoraciones pendientes y después baja la media de cada stand del evento activo a `ranking_cache`. Si el perfil es el `ADMIN` organizador, baja también las `event_ratings` de su evento.
- **Una fila inválida nunca bloquea la cola:** si el servidor la rechaza por RLS o por un `CHECK`, se descarta con un aviso en consola.

Se reutiliza el diseño de la Spec 04 (`GamificationRemotePort`, `syncGamification`, `ranking_cache`, `IRankingProjectionPort`). Solo cambian dos cosas: la media se sirve con una RPC en lugar de la view `stand_ranking`, y la cola descarta las filas rechazadas.

## 2. Alcance

**Incluido:**

- Migración remota `0012_valoraciones.sql`:
  - `stand_ratings.evento_id`, que rellena un trigger a partir del stand.
  - La tabla `event_ratings`.
  - La función `puede_valorar_evento`.
  - El nuevo RLS de las dos tablas.
  - La RPC `ranking_stands`.
  - El `CHECK` de `user_achievements.code` con los códigos de la insignia «Crítico de stands» (`CRITICO_BRONCE`, `CRITICO_PLATA`, `CRITICO_ORO`; Spec 14b).
  - Su reflejo en `schema.sql`.
- Migración local nº 18: tabla `event_ratings` y el mismo `CHECK` de `user_achievements` en SQLite.
- `SyncableGamificationTable` y `GamificationRepositoryPort` ampliados con `event_ratings`, la sustitución de `ranking_cache` y la inserción de las `event_ratings` bajadas.
- `GamificationRemotePort` ampliado con la subida y la bajada de `event_ratings`; `downloadStandRanking` pasa a usar la RPC.
- Caso de uso `syncGamification` (dominio, sin React Native), limitado a las valoraciones, con la serialización de `syncEventos`.
- Adaptador `src/sync/supabaseGamificationRemote.ts`.
- Disparo desde `GamificationProvider`.
- Script de verificación `supabase/verificacion/07_valoraciones.sql`.
- Contrato de datos del dashboard del organizador (lo implementa TASK-56, #90).
- Actualización de `contracts/supabase-sync.md`, `contracts/ranking-projection-port.md`, `CLAUDE.md` y de los diagramas ER del `README.md`.

**Fuera de alcance:**

- **UI, XP y reglas** de la valoración de stands y del evento, más el orden del ranking: Spec 14b.
- **`SqliteRankingProjection`** (implementación de `IRankingProjectionPort`): Spec 14b (#88).
- **Cambiar `OrganizerDashboardRepository` y la pantalla del Resumen:** TASK-56 (#90). Aquí solo se fija qué datos leen.
- **Subir las demás tablas de gamificación** (`user_stamps`, `xp_transactions`, `user_achievements`, `attendee_factions`, `roulette_spins`) y cerrar su RLS: quedan para sus tareas. `syncGamification` se diseña para añadirlas después.
- **La view `faction_scores`** y la bajada de facciones, trivia y configuración (T066 y T070 de la Spec 04).
- **Comprobar el sello previo en el servidor.**
- **Editar o borrar valoraciones**, y la moderación de comentarios.
- **Valoraciones de demo** en `seed.sql` y `demoSeedData.ts`.
- **La tabla antigua `ratings`:** se conserva sin cambios, como decidió la Spec 04.

## 3. Modelo de Datos

### Supabase: `supabase/migrations/0012_valoraciones.sql` (y `schema.sql`)

```sql
BEGIN;

-- 1. evento_id en stand_ratings: siempre el del stand (el cliente no lo envía).
ALTER TABLE public.stand_ratings ADD COLUMN evento_id UUID REFERENCES public.eventos(id);
UPDATE public.stand_ratings r SET evento_id = s.evento_id FROM public.stands s WHERE s.id = r.stand_id;
-- Las filas cuyo stand no tiene evento (anteriores a la Spec 09b) no cuentan en ningún ranking.
DELETE FROM public.stand_ratings WHERE evento_id IS NULL;
ALTER TABLE public.stand_ratings ALTER COLUMN evento_id SET NOT NULL;
CREATE INDEX idx_stand_ratings_evento ON public.stand_ratings(evento_id);

CREATE FUNCTION public.fijar_evento_stand_rating() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT evento_id INTO NEW.evento_id FROM public.stands WHERE id = NEW.stand_id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_stand_ratings_evento BEFORE INSERT ON public.stand_ratings
FOR EACH ROW EXECUTE FUNCTION public.fijar_evento_stand_rating();

-- 2. Valoración del evento.
CREATE TABLE public.event_ratings (
  id UUID PRIMARY KEY,
  evento_id UUID NOT NULL REFERENCES public.eventos(id),
  user_id UUID NOT NULL REFERENCES public.users(id),
  stars SMALLINT NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment TEXT CHECK (comment IS NULL OR char_length(comment) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT event_ratings_evento_user_key UNIQUE (evento_id, user_id)
);
ALTER TABLE public.event_ratings ENABLE ROW LEVEL SECURITY;

-- 3. ¿Puede auth.uid() valorar en este evento? Miembro asistente del evento abierto,
--    activo o dado de baja por finalizar_evento (mismo now() en la transacción).
CREATE FUNCTION public.puede_valorar_evento(p_evento_id UUID) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.evento_miembros m
    JOIN public.eventos e ON e.id = m.evento_id
    WHERE m.evento_id = p_evento_id
      AND m.user_id = auth.uid()
      AND m.rol IN ('ATTENDEE', 'VIP', 'EXHIBITOR')
      AND e.deleted_at IS NULL
      AND e.abierto_at IS NOT NULL
      AND (m.deleted_at IS NULL
           OR (e.finalizado_at IS NOT NULL AND m.deleted_at >= e.finalizado_at))
  );
$$;
REVOKE EXECUTE ON FUNCTION public.puede_valorar_evento(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.puede_valorar_evento(UUID) TO authenticated;

-- 4. RLS. Sin UPDATE ni DELETE (inmutables).
DROP POLICY IF EXISTS stand_ratings_select ON public.stand_ratings;
DROP POLICY IF EXISTS stand_ratings_insert ON public.stand_ratings;
CREATE POLICY stand_ratings_select ON public.stand_ratings FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY stand_ratings_insert ON public.stand_ratings FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.stands s
                WHERE s.id = stand_id AND s.deleted_at IS NULL
                  AND public.puede_valorar_evento(s.evento_id))
  );

CREATE POLICY event_ratings_select ON public.event_ratings FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.es_organizador(evento_id));
CREATE POLICY event_ratings_insert ON public.event_ratings FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.puede_valorar_evento(evento_id));

REVOKE UPDATE, DELETE ON public.stand_ratings, public.event_ratings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.event_ratings TO authenticated;

-- 5. Media de cada stand para los miembros activos y el organizador.
CREATE FUNCTION public.ranking_stands(p_evento_id UUID)
RETURNS TABLE (evento_id UUID, stand_id UUID, bayesian_score NUMERIC, average_stars NUMERIC,
               rating_count INTEGER, stamp_count INTEGER)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT (public.es_organizador(p_evento_id) OR public.es_miembro(p_evento_id)) THEN
    RAISE EXCEPTION 'no_autorizado' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH r AS (
    SELECT sr.stand_id, sr.stars FROM public.stand_ratings sr
    JOIN public.stands s ON s.id = sr.stand_id AND s.deleted_at IS NULL
    WHERE sr.evento_id = p_evento_id
  ), c AS (SELECT COALESCE(AVG(stars), 0) AS media FROM r)
  SELECT p_evento_id, s.id,
         ROUND((COUNT(r.stars) * COALESCE(AVG(r.stars), 0) + 5 * c.media) / (COUNT(r.stars) + 5), 2),
         ROUND(AVG(r.stars), 2),
         COUNT(r.stars)::INTEGER,
         (SELECT COUNT(*)::INTEGER FROM public.user_stamps us WHERE us.stand_id = s.id)
  FROM public.stands s CROSS JOIN c
  LEFT JOIN r ON r.stand_id = s.id
  WHERE s.evento_id = p_evento_id AND s.deleted_at IS NULL
  GROUP BY s.id, c.media;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ranking_stands(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ranking_stands(UUID) TO authenticated;

-- 6. Insignia «Crítico de stands» (Spec 14b). EXPERT_CRITIC se conserva solo para filas
--    históricas; el cliente deja de generarlo. Comprueba el nombre real del CHECK antes de borrarlo.
ALTER TABLE public.user_achievements DROP CONSTRAINT IF EXISTS user_achievements_code_check;
ALTER TABLE public.user_achievements ADD CONSTRAINT user_achievements_code_check
  CHECK (code IN ('EARLY_BIRD', 'EXPERT_CRITIC', 'SPEEDRUNNER',
                  'CRITICO_BRONCE', 'CRITICO_PLATA', 'CRITICO_ORO'));

COMMIT;
```

- Un stand sin valoraciones devuelve `bayesian_score = C` (o 0 si el evento no tiene ninguna) y `average_stars = NULL`, como fija `contracts/ranking-projection-port.md`.
- `stamp_count` será 0 mientras los sellos no se suban (fuera de alcance).
- La RPC no devuelve `user_id` ni filas individuales.

### SQLite: migración nº 18 al final de `MIGRATIONS` en `initializeDatabase.ts`

```sql
CREATE TABLE event_ratings (
  id TEXT PRIMARY KEY NOT NULL,
  evento_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment TEXT CHECK (comment IS NULL OR length(comment) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
  UNIQUE (evento_id, user_id)
);
CREATE INDEX idx_event_ratings_synced ON event_ratings(synced);

-- SQLite no permite cambiar un CHECK: se reconstruye user_achievements como en la nº 17,
-- con las mismas columnas que tenga en ese momento y copiando todas sus filas.
DROP INDEX IF EXISTS idx_user_achievements_synced;
ALTER TABLE user_achievements RENAME TO user_achievements_v17;
CREATE TABLE user_achievements (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  evento_id TEXT NOT NULL,
  code TEXT NOT NULL
    CHECK (code IN ('EARLY_BIRD', 'EXPERT_CRITIC', 'SPEEDRUNNER',
                    'CRITICO_BRONCE', 'CRITICO_PLATA', 'CRITICO_ORO')),
  unlocked_at TEXT NOT NULL,
  synced INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
  UNIQUE (user_id, evento_id, code)
);
INSERT INTO user_achievements (id, user_id, evento_id, code, unlocked_at, synced)
  SELECT id, user_id, evento_id, code, unlocked_at, synced FROM user_achievements_v17;
DROP TABLE user_achievements_v17;
CREATE INDEX idx_user_achievements_synced ON user_achievements(synced);
```

- Si TASK-41 (Spec 12) se mergea antes y ya ha cambiado `user_achievements` (`code` opcional, `achievement_id`), la reconstrucción debe partir de su esquema y no perder esas columnas.

- `event_ratings` local guarda las valoraciones propias (`synced = 0` hasta subirlas) y, en el móvil del `ADMIN` organizador, las bajadas del evento (`synced = 1`).
- Sin FK a `users`: el `users` local no guarda al `ADMIN` ni a todos los asistentes.
- `stand_ratings` local no cambia: sin `evento_id`, se sigue uniendo con `stands` como hace `listRatings`.
- `ranking_cache` ya existe (migración nº 4): `evento_id`, `stand_id`, `score`, `rating_count`, `average`, `stamp_count`. Se reemplaza entera por evento en una transacción.
- La hora de la última bajada se guarda en `local_sync_state` con `scope = 'gamification_ranking:<eventoId>'`.

### Contrato común con la Spec 14b

| Dato | Lo escribe | Lo lee |
| --- | --- | --- |
| `stand_ratings` local (`synced = 0`) | 14b (`RatingRepository.rateStand`) | 14a (subida) |
| `event_ratings` local (`synced = 0`) | 14b (valorar el evento) | 14a (subida) |
| `ranking_cache` + `local_sync_state` | 14a (bajada de `ranking_stands`) | 14b (`SqliteRankingProjection`) |
| `event_ratings` local (`synced = 1`, organizador) | 14a (bajada) | TASK-56 (dashboard) |

### Puertos (`src/domain/gamification/ports.ts`)

```ts
export type SyncableGamificationTable = /* … actuales … */ | 'event_ratings';

/** Fila de `event_ratings`. `comment` ya recortado: nunca cadena vacía. */
export interface EventRating {
  id: UUID;
  evento_id: UUID;
  user_id: UUID;
  stars: StarRating;
  comment: string | null;
  created_at: IsoDateTime;
}

// GamificationRepositoryPort (añadidos)
listPendingEventRatings(): Promise<EventRating[]>;
/** INSERT OR IGNORE con synced = 1 (filas bajadas por el organizador). */
insertDownloadedEventRatings(rows: readonly EventRating[]): Promise<void>;
/** Borra y vuelve a insertar el ranking del evento y fija local_sync_state, en una transacción. */
replaceRankingCache(eventoId: UUID, rows: readonly RemoteStandRankingRow[], syncedAt: IsoDateTime): Promise<void>;

// GamificationRemotePort (añadidos; downloadStandRanking ya existe y pasa a llamar a la RPC)
uploadEventRatings(rows: readonly EventRating[]): Promise<UploadResult>;
downloadEventRatings(eventoId: UUID): Promise<EventRating[]>;

/** Resultado por fila de una subida: qué ids se confirman y cuáles se descartan. */
export interface UploadResult {
  confirmed: UUID[];   // insertadas o ya existentes (23505 / ON CONFLICT DO NOTHING)
  discarded: { id: UUID; code: string }[]; // 42501 (RLS) o 23514 (CHECK)
}
```

`uploadStandRatings` pasa a devolver `UploadResult`. Los métodos de subida de las demás tablas no cambian hasta que se implementen.

## 4. Plan de Implementación

Cada paso deja el sistema funcionando y con `npm run test:domain`, `npx tsc --noEmit`, `npm run lint` y `npm test` en verde.

1. **Migración remota (TASK-51).**
   - Crear `supabase/migrations/0012_valoraciones.sql` (o el siguiente número libre al mergear) y reflejarla en `schema.sql`.
   - Aplicarla en el proyecto remoto con el MCP de Supabase y registrarla en el historial de migraciones.
   - Actualizar el orden de aplicación en `supabase/README.md`.
2. **Verificación remota (TASK-51).** Crear `supabase/verificacion/07_valoraciones.sql` con los casos de la US-14a.1 y ejecutarlo contra el proyecto.
3. **Migración local (TASK-51).**
   - Añadir la migración nº 18 al final de `MIGRATIONS` y su test en `tests/`: crea `event_ratings`, amplía el `CHECK` de `user_achievements` conservando sus filas y es idempotente.
   - Actualizar los diagramas ER del `README.md`.
4. **Puertos y repositorio (TASK-52).**
   - Ampliar `ports.ts` según la sección 3.
   - Implementar en `GamificationRepository` `listPendingEventRatings`, `insertDownloadedEventRatings`, `replaceRankingCache` y `markSynced('event_ratings', …)`.
   - Tests con `node:sqlite`.
5. **Caso de uso (TASK-52).** Crear `src/domain/gamification/syncGamification.ts` (TS puro), en este orden:
   - Serializar las ejecuciones: una a la vez y, si se pide otra mientras corre, se repite al terminar.
   - Subir `stand_ratings` y después `event_ratings`: `markSynced` de `confirmed` y de `discarded`, y `console.warn` por cada descartada.
   - Bajar el ranking del evento activo a `ranking_cache`.
   - Si el perfil es el organizador, bajar sus `event_ratings`.
   - Tests en `tests/gamificationSync.test.mjs` con un `InMemoryRemote`.
6. **Adaptador Supabase (TASK-52).** Crear `src/sync/supabaseGamificationRemote.ts`:
   - Subida: `upsert(rows, { onConflict, ignoreDuplicates: true })` sin `synced` ni `evento_id` en `stand_ratings`, en lotes de 500. Si falla un lote, se reintenta fila a fila para clasificar los errores.
   - Bajada: `rpc('ranking_stands', { p_evento_id })` y `select` de `event_ratings` por `evento_id`.
   - Tests con `__tests__/helpers/fakeSupabase.ts`.
7. **Disparo (TASK-52).** En `GamificationProvider`, lanzar `syncGamification`:
   - al montar;
   - al pasar de offline a online (`useNetworkState`);
   - tras cada valoración si hay red: lo expone el provider y lo llama la 14b.

   Requiere `ensureSession()`: sin sesión se omite. El evento activo y el rol global salen de `PerfilActivo`. Los errores solo se registran.
8. **Documentación (TASK-52).** Actualizar `contracts/supabase-sync.md` (RPC en lugar de la view `stand_ranking`, `event_ratings` y la política de descartes), `contracts/ranking-projection-port.md` (origen remoto) y `CLAUDE.md`.

## 5. Historias de Usuario

### [US-14a.1] Valoraciones protegidas en el servidor (TASK-51)
- **Como** organizador del evento
- **Quiero** que solo los asistentes del evento puedan valorar, y solo en su nombre
- **Para** que el ranking y la nota del evento sean fiables

**Criterios de Aceptación (Definition of Done):**
- [ ] `0012` está en `supabase/migrations/`, reflejada en `schema.sql`, aplicada en el proyecto remoto y visible en su historial de migraciones.
- [ ] Las `stand_ratings` existentes tienen `evento_id` igual al de su stand. Un `INSERT` con un `evento_id` distinto queda guardado con el del stand.
- [ ] `07_valoraciones.sql` comprueba que se rechaza (42501):
  - valorar con otro `user_id`;
  - valorar un stand de otro evento;
  - valorar siendo `STAFF`;
  - valorar con el evento en preparación;
  - valorar un stand borrado;
  - valorar habiendo abandonado el evento antes de finalizarlo.
- [ ] El mismo script comprueba que **se acepta** la valoración de un `ATTENDEE` activo y la de un `ATTENDEE` dado de baja por `finalizar_evento`.
- [ ] Valorar dos veces el mismo stand o el mismo evento devuelve 23505. Un comentario de 0 o de 501 caracteres devuelve 23514.
- [ ] Un `UPDATE` o un `DELETE` sobre `stand_ratings` o `event_ratings` por REST no cambia ninguna fila.
- [ ] `user_achievements` acepta `CRITICO_BRONCE`, `CRITICO_PLATA` y `CRITICO_ORO` y rechaza un código desconocido con 23514.
- [ ] Un asistente solo lee sus propias filas de las dos tablas. El `ADMIN` organizador lee todas las `event_ratings` de su evento y ninguna de otro.
- [ ] `ranking_stands`:
  - devuelve una fila por stand no borrado del evento, con la media bayesiana (`m = 5`) redondeada a 2 decimales;
  - devuelve `average_stars = NULL` en los stands sin valoraciones;
  - lanza 42501 a quien no es organizador ni miembro activo.

### [US-14a.2] Subir las valoraciones hechas sin conexión (TASK-52)
- **Como** asistente
- **Quiero** que mis valoraciones lleguen al servidor cuando vuelva la red
- **Para** que cuenten en el ranking aunque las haya hecho en modo avión

**Criterios de Aceptación (Definition of Done):**
- [ ] La migración local nº 18 crea `event_ratings` y su test pasa sobre una BD con `user_version = 17`.
- [ ] Tras la nº 18, `user_achievements` local acepta los códigos `CRITICO_*` y conserva todas las filas que tenía.
- [ ] `syncGamification` sube `stand_ratings` y después `event_ratings` con `synced = 0` y las deja con `synced = 1` al confirmarse. No envía `synced`, y en `stand_ratings` tampoco `evento_id`.
- [ ] Repetir la subida tras un fallo a mitad no duplica nada en el remoto (`ON CONFLICT DO NOTHING`).
- [ ] Una fila rechazada con 42501 o 23514 queda con `synced = 1`, se registra con `console.warn` y no impide subir las demás del lote.
- [ ] Un error de red o un 23503 deja las filas con `synced = 0` para el siguiente intento.
- [ ] Dos llamadas simultáneas a `syncGamification` ejecutan una sola subida y repiten al terminar.
- [ ] Sin sesión (`ensureSession()` devuelve `false`) no se llama a Supabase.
- [ ] Se lanza al montar `GamificationProvider` y al recuperar la conexión, y nunca bloquea la UI.

### [US-14a.3] Bajar la media de cada stand y las valoraciones del evento (TASK-52)
- **Como** asistente u organizador
- **Quiero** tener en el móvil la media de cada stand y, si organizo, las valoraciones de mi evento
- **Para** ver el ranking y el resumen sin conexión

**Criterios de Aceptación (Definition of Done):**
- [ ] Con un evento activo, `syncGamification` reemplaza `ranking_cache` de ese evento con el resultado de `ranking_stands` en una sola transacción. Si falla, la caché anterior sigue intacta.
- [ ] Tras la bajada, `local_sync_state` tiene `scope = 'gamification_ranking:<eventoId>'` con la hora de la sincronización.
- [ ] Ninguna bajada guarda en SQLite valoraciones individuales de otros asistentes, salvo las `event_ratings` en el móvil del `ADMIN` organizador.
- [ ] Si el perfil es el `ADMIN` organizador, las `event_ratings` del evento se insertan en local con `synced = 1`, sin duplicar las ya bajadas.
- [ ] Sin evento activo no se baja nada.

## 6. Decisiones Tomadas y Descartadas

- **Sí:** reutilizar el diseño de la Spec 04 (`GamificationRemotePort`, `syncGamification`, `ranking_cache`, `IRankingProjectionPort`). Es el diseño aprobado y la tabla local ya existe.
- **No:** crear `stand_rating_summary_local`, como proponían las issues #84 y #91. Duplicaba `ranking_cache`.
- **Sí:** `syncGamification` solo con valoraciones. Las demás tablas se añaden en sus tareas sin rehacer el caso de uso.
- **No:** implementar ahora toda la sincronización de gamificación (T069–T072 completas). Multiplica el trabajo y el RLS que hay que cerrar.
- **No:** un `ratingsSync.ts` aparte. Divergía del diseño de la Spec 04.
- **Sí:** el sello previo solo se comprueba en el móvil. Así no depende de que se suban los sellos (#31).
- **No:** exigir `user_stamps` remoto en el RLS. Queda como riesgo aceptado.
- **Sí:** la media se sirve con la RPC `SECURITY DEFINER` `ranking_stands`. El SELECT de `stand_ratings` queda cerrado a las filas propias, nadie ve quién votó qué, y sigue el patrón de `unirse_a_evento`.
- **No:** la view `stand_ranking` con `security_invoker` de la Spec 04. Con el SELECT cerrado solo agregaría las filas propias.
- **No:** una view con los permisos del propietario. Es más fácil dejarla abierta por error.
- **No:** abrir la lectura a los miembros y calcular la media en el móvil. Expone quién vota qué.
- **Sí:** solo `created_at`, sin `updated_at` ni `deleted_at`. Las valoraciones son append-only, como `xp_transactions`. El borrado de un stand se respeta uniendo con `stands.deleted_at IS NULL`.
- **Sí:** se acepta a quien era miembro cuando se finalizó el evento. No se pierde lo valorado sin red y la 14b puede permitir valorar el evento al terminar.
- **No:** exigir ser miembro activo.
- **Sí:** las filas rechazadas por RLS o por un `CHECK` se descartan (`synced = 1` y aviso). Si se reintentaran, fallarían siempre y llenarían la cola.
- **No:** reintentar indefinidamente.
- **Sí:** el 23503 (FK) se reintenta, porque puede ser transitorio: un stand creado sin conexión aún no subido.
- **Sí:** `stand_ratings.evento_id` lo fija un trigger desde el stand. Imposible que no coincida y no hace falta migrar `stand_ratings` local.
- **No:** que lo envíe el cliente.
- **Sí:** `syncGamification` se lanza desde `GamificationProvider`, como dice `contracts/supabase-sync.md`. El módulo de gamificación queda independiente de `syncEventos`.
- **Sí:** el dashboard del organizador lee las `event_ratings` bajadas a SQLite. Funciona sin conexión con la misma tabla.
- **No:** una RPC de resumen con su propia caché.
- **Sí:** `SqliteRankingProjection` es de la Spec 14b. La 14a solo deja `ranking_cache` relleno.
- **Sí:** también valoran stands solo `ATTENDEE`, `VIP` y `EXHIBITOR`, igual que el evento. Valorar es una acción del asistente (Spec 04, US-04.1); el `STAFF` y el `ADMIN` no consiguen sellos.
- **Sí:** el `CHECK` de `user_achievements` para la insignia «Crítico de stands» de la Spec 14b va en esta spec, porque la 14a es la dueña del esquema y la 14b no toca tablas. `EXPERT_CRITIC` se sigue admitiendo solo para filas históricas, igual que hizo la Spec 12 con `SECTOR_EXPLORER`.
- **Sí:** se borran las `stand_ratings` remotas cuyo stand no tiene evento. Son de la demo anterior a la Spec 09b y no podrían cumplir `evento_id NOT NULL`.

## 7. Riesgos Identificados

- **Sin sello en el servidor:** un cliente modificado podría valorar un stand sin haberlo sellado, aunque solo en su nombre, una vez por stand y en su evento. Se acepta hasta que se suban los sellos.
- **Número de migración:** TASK-41 a TASK-44 (Spec 12) también añadirán migraciones remotas y locales. Hay que usar el siguiente número libre al mergear, `0012` y la nº 18 si nadie se adelanta, y no editar nunca una ya publicada.
- **`user_achievements` en dos specs:** TASK-41 (Spec 12) también la modifica. Quien mergee después adapta su migración al esquema del otro.
- **`stamp_count` a 0:** hasta que se suban los sellos, el ranking muestra 0 sellos por stand. La 14b no debe usarlo como criterio de orden.
- **`upsert` con `ignoreDuplicates` y RLS:** PostgREST necesita la policy de INSERT y no pide SELECT si se usa `returning: 'minimal'`. Hay que comprobarlo en `07_valoraciones.sql` y en el adaptador.
- **Descartes silenciosos:** una fila descartada solo deja rastro en consola. Si la 14b quiere avisar al usuario, debe pedirlo como cambio de esta spec.

## Lo que **no** incluye esta spec

- Pantallas para valorar, estrellas, XP, `StandRatingSubmitted` ni la lógica de la insignia «Crítico de stands» (Spec 14b).
- El orden del ranking ni su pantalla (Spec 14b, #88).
- Cambios en `OrganizerDashboardRepository` ni en el Resumen (TASK-56, #90).
- La sincronización de sellos, XP, logros, facciones o ruleta.
