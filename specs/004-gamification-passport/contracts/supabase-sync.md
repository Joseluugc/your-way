# Contrato: Sincronización de Gamificación con Supabase

Lo implementa `src/sync/supabaseGamificationRemote.ts` (`supabaseRatingsRemote`, la parte `RatingsRemotePort` de `GamificationRemotePort`) y lo orquesta el caso de uso `src/domain/gamification/syncGamification.ts`.

> **Estado (Spec 14a, TASK-52):** hoy solo se sincronizan las valoraciones: subida de `stand_ratings` y `event_ratings`, bajada de la RPC `ranking_stands` y, para el `ADMIN` organizador, de las `event_ratings` de su evento. Las demás tablas se añadirán en sus tareas sin rehacer el caso de uso.

## Disparo y serialización

- Se lanza al montar `GamificationProvider` (y al cambiar de perfil o de evento), al pasar de offline a online (`useConexion`) y, si hay red, tras cada sello y cada valoración (`useGamification().sincronizar`). Sube primero los sellos (`user_stamps`, `ON CONFLICT (user_id, stand_id) DO NOTHING`), porque el premio de salida de la Spec 12 los cuenta en el servidor.
- El contexto sale de `PerfilActivo` (`contextoSyncGamification`): un `USER` usa su evento; un `ADMIN`, su evento activo de la tabla local `eventos` (organizador).
- Una sola ejecución a la vez; si se pide otra mientras corre, se repite al terminar (mismo patrón que `syncEventos` en `src/sync/eventosSync.ts`).
- Antes de nada llama a `ensureSession()` (`src/lib/supabase.ts`).
- Si falla, las filas siguen con `synced = 0` y se reintentan en la siguiente ejecución. El error nunca bloquea la UI.

## Subida (filas con `synced = 0`, lotes de hasta 500)

El orden respeta las FKs:

| # | Tabla | `onConflict` | Modo | Notas |
|---|-------|--------------|------|-------|
| 1 | `attendee_factions` | `user_id,evento_id` | `ignoreDuplicates: true` | |
| 2 | `user_stamps` | `user_id,stand_id` | `ignoreDuplicates: true` | inserción del sello |
| 2b | `user_stamps` (trivia resuelta tras subir) | `id` | `update … where trivia_result = 'PENDING'` | solo `trivia_result`, `trivia_answered_at` |
| 3 | `stand_ratings` | `user_id,stand_id` | `ignoreDuplicates: true` | sin `evento_id` (lo fija un trigger desde el estand) |
| 3b | `event_ratings` | `evento_id,user_id` | `ignoreDuplicates: true` | Spec 14a |
| 4 | `user_achievements` | `user_id,evento_id,code` | `ignoreDuplicates: true` | |
| 5 | `roulette_spins` | `user_id,evento_id,trigger_stamp_count` | insert `ignoreDuplicates` + update de estado | el estado solo avanza (`PENDING < SPUN < CONSUMED/CLAIMED`) |
| 6 | `xp_transactions` | `source_type,reference_id` | `ignoreDuplicates: true` | siempre al final |

- `upsert(rows, { onConflict, ignoreDuplicates: true })` ≡ `INSERT … ON CONFLICT (…) DO NOTHING`.
- No se envían `synced` ni ninguna columna local. Las fechas de los hechos (`scanned_at`, `created_at`, …) las fija el cliente porque son el instante real del hecho; no hacen de cursor.
- Tras cada lote confirmado, `UPDATE … SET synced = 1 WHERE id IN (…)` en local. Es la única actualización que permiten los triggers append-only.
- **Valoraciones: resultado por fila (`UploadResult`, Spec 14a).** Si un lote falla, se reintenta fila a fila:
  - sin error o `23505` (ya existía): confirmada, `synced = 1`;
  - `42501` (RLS) o `23514` (`CHECK`): descartada, `synced = 1` y `console.warn`, porque fallaría siempre;
  - `23503` (FK, p. ej. un estand aún no subido) u otro código: sigue `synced = 0`;
  - error de red (sin código): se aborta y lo que falte sigue pendiente.
- **Conflicto por clave natural con otro `id`** (p. ej. el mismo sello creado dos veces en reinstalaciones): el remoto conserva la primera fila, el local marca la suya `synced = 1` y la siguiente bajada corrige las proyecciones. No se duplican puntos porque `xp_transactions` referencia el `reference_id` que ya existe.

## Bajada

| Recurso | Filtro | Destino local | Estrategia |
|---------|--------|---------------|-----------|
| `factions` | `evento_id` | `factions` | reemplazo |
| `stand_trivia` | estands del evento | `stand_trivia` | reemplazo |
| `gamification_config` | `evento_id` | `gamification_config` | reemplazo |
| `stands.zone_id` | — | lo baja la sync de mapa (Rafa) | — |
| RPC `ranking_stands(p_evento_id)` | evento activo | `ranking_cache` | reemplazo en transacción (Spec 14a) |
| `event_ratings` (solo el `ADMIN` organizador) | `evento_id` | `event_ratings` (`synced = 1`) | `INSERT OR IGNORE` (Spec 14a) |
| view `faction_scores` | `evento_id` | `faction_score_cache` | reemplazo en transacción |

Al terminar, `local_sync_state(scope = 'gamification_ranking:<eventoId>', last_synced_at = now)`.

## Seguridad (RLS)

- `SELECT` e `INSERT` para `authenticated` en todas las tablas; `UPDATE` solo en `user_stamps` y `roulette_spins`; ninguna policy de `DELETE`.
- Excepción (Spec 14a, `0012_valoraciones.sql`): `stand_ratings` y `event_ratings` solo se insertan en nombre propio, por un `ATTENDEE`/`VIP`/`EXHIBITOR` de un evento abierto (`puede_valorar_evento`); cada uno lee solo las suyas y el organizador las `event_ratings` de su evento. La media de cada estand se lee con la RPC `ranking_stands`.
- `xp_transactions`, `stand_ratings` y `user_achievements` no tienen policy de `UPDATE`, así que son inmutables en el servidor.
- Las views (`faction_scores`, pendiente) se exponen con `security_invoker = true`.
