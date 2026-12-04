# Contrato: `IRankingProjectionPort`

Puerto de consulta, de solo lectura, que expone el módulo de Gamificación para la pantalla de Ranking y el Dashboard de organización (Joselu). Está definido en `app-eventos/src/modules/gamification/application/ports/IRankingProjectionPort.ts` y su implementación por defecto es `infrastructure/sqlite/SqliteRankingProjection.ts`, que lee las cachés locales que rellena la sync.

```ts
export interface StandRankingEntry {
  standId: string;
  standName: string;
  position: number;        // 1-based
  bayesianScore: number;   // 0..5, 2 decimales
  averageStars: number | null;
  ratingCount: number;
  stampCount: number;
}

export interface FactionScore {
  factionId: string;
  name: string;
  colorHex: string;
  totalXp: number;
  memberCount: number;
}

export interface IRankingProjectionPort {
  getStandRanking(eventoId: string): Promise<StandRankingEntry[]>;
  getFactionScores(eventoId: string): Promise<FactionScore[]>;
  /** Hora de la última proyección bajada del servidor; null si nunca se ha sincronizado. */
  getLastUpdatedAt(eventoId: string): Promise<string | null>;
}
```

## Semántica

### Ranking de estands (FR-017)
- `bayesianScore = (v·R + m·C) / (v + m)`, donde `v` = número de valoraciones del estand, `R` = su media, `C` = media de todas las valoraciones del evento y `m = 5`.
- Un estand sin valoraciones tiene `bayesianScore = C` (o 0 si el evento no tiene ninguna valoración) y `averageStars = null`.
- Orden: `bayesianScore` desc → `ratingCount` desc → `standName` asc (sin distinguir mayúsculas). `position` es consecutivo, sin posiciones repetidas por empate.
- Incluye todos los estands del evento (no borrados).

### Marcador de facciones (FR-018)
- `totalXp = Σ xp_transactions.final_xp` de los miembros, atribuyendo cada transacción a `COALESCE(xp.faction_id, attendee_factions.faction_id)`.
- Incluye facciones con 0 XP. Orden: `totalXp` desc → `name` asc.

### Datos sin conexión (FR-019)
- Los métodos nunca acceden a la red: devuelven la última proyección guardada en local, combinada con los datos locales aún no sincronizados del propio dispositivo (valoraciones y XP pendientes), para que el asistente vea su aportación al momento.
- `getLastUpdatedAt` permite a la UI mostrar «Actualizado a las HH:MM».

## Origen remoto (Supabase)

```sql
-- RPC ranking_stands(p_evento_id) (Spec 14a, 0012_valoraciones.sql): una fila por estand no borrado
--   con bayesian_score (m = 5), average_stars (NULL sin valoraciones), rating_count y stamp_count.
--   Solo para el organizador y los miembros activos (42501 al resto); nunca devuelve user_id.
-- view faction_scores: una fila por facción con total_xp, member_count (pendiente, T066).
```

`syncGamification` (`src/domain/gamification/syncGamification.ts`) llama a la RPC con el evento activo y reemplaza `ranking_cache` de ese evento en una transacción, junto con `local_sync_state (scope = 'gamification_ranking:<eventoId>')`: si la bajada falla, la caché anterior queda intacta. Se sustituyó la view `stand_ranking` porque el SELECT de `stand_ratings` está cerrado a las filas propias (Spec 14a). `faction_score_cache` aún no se rellena.
