# Secuencia: valorar un stand sellado

Diagrama de secuencia de la valoración de un stand (TASK-76, Spec 14b, US-14b.2). Va en el **Anexo II** de la memoria. La imagen exportada es [`secuencia-valoracion.png`](secuencia-valoracion.png).

```mermaid
sequenceDiagram
    autonumber
    actor A as Asistente
    participant M as ValorarStandModal
    participant D as submitStandRating<br/>(dominio)
    participant R as RatingRepository<br/>(GamificationRepository)
    participant L as SQLite local
    participant S as syncGamification
    participant SB as Supabase

    A->>M: Elige de 1 a 5 estrellas y pulsa «Enviar»
    M->>D: submitStandRating(userId, standId, eventoId, estrellas)

    rect rgba(238, 244, 255, 0.6)
        Note over D,L: Una sola transacción, sin red
        D->>R: getStamp y getRating
        R->>L: SELECT user_stamps / stand_ratings
        L-->>R: sello y valoración previa
        D->>D: assertCanRate (con sello, sin valorar, 1–5)
        D->>R: insertRating(rating)
        R->>L: INSERT stand_ratings (synced = 0)
        D->>R: nivelesNuevos de «Crítico de stands»
        R->>L: INSERT user_achievements (synced = 0), si hay nivel nuevo
    end

    D-->>M: valoración guardada
    Note over D: Publica StandRatingSubmitted y, por nivel nuevo,<br/>HapticFeedbackRequested y el aviso flotante
    M-->>A: La tarjeta muestra las estrellas al momento

    Note over M,S: GamificationProvider llama a sincronizar() tras guardar
    alt Sin conexión
        S-->>S: La fila queda en synced = 0 para el siguiente intento
    else Con conexión
        S->>SB: rpc ranking_stands(p_evento_id)
        SB-->>S: media y número de valoraciones por stand
        S->>L: replaceRankingCache (ranking_cache)
        S->>SB: upsert stand_ratings (onConflict user_id, stand_id)
        Note over SB: RLS: solo la valoración propia y como<br/>miembro del evento, sin UPDATE ni DELETE
        SB-->>S: filas confirmadas o descartadas
        S->>L: markSynced (synced = 1)
    end
```

**Pie de figura:** *Figura X. Diagrama de secuencia de la valoración de un stand sellado: se guarda primero en SQLite y se sincroniza después con Supabase.*

## Cómo leerlo

Cada columna es un participante y el tiempo avanza hacia abajo. Las flechas continuas son llamadas y las discontinuas, respuestas. El recuadro azul es la transacción local y el bloque `alt` separa los dos casos de la sincronización: sin conexión y con conexión.

## Pasos

| Pasos | Qué ocurre | Dónde |
|---|---|---|
| 1–2 | El asistente elige las estrellas y el modal llama al caso de uso. | `ValorarStandModal`, `useValorarStand` |
| 3–10 | **Escritura local primero**: en una sola transacción se comprueba que tiene sello y que no ha valorado (`assertCanRate`), se guarda la valoración y, si toca, el nivel de «Crítico de stands», todo con `synced = 0`. Si algo falla, no queda nada guardado. Valorar no da XP (Spec 17). | `submitStandRating`, `RatingRepository`, SQLite |
| 11–12 | Se publican `StandRatingSubmitted` y, por nivel nuevo, `HapticFeedbackRequested` y el aviso flotante. La tarjeta del pasaporte se actualiza sin esperar a la red. El ranking también, porque `SqliteRankingProjection` suma las valoraciones propias con `synced = 0`. | Bus de eventos, pasaporte |
| 13 | Sin conexión, la fila sigue pendiente y se sube en el siguiente intento. | `syncGamification` |
| 14–16 | Con conexión, primero se baja: la RPC `ranking_stands` devuelve la media de cada stand y se guarda en `ranking_cache`. Bajar antes de subir evita que un rechazo deje el móvil sin los datos remotos. | `syncGamification`, Supabase |
| 17–19 | Después se sube con `upsert` (`ignoreDuplicates`), que no duplica filas si se repite. La RLS de `stand_ratings` (Spec 14a) solo acepta la valoración propia de un miembro del evento y no permite `UPDATE` ni `DELETE`. Las filas confirmadas o descartadas quedan con `synced = 1`. | `supabaseGamificationRemote`, Supabase |

## Participantes

| Participante | Archivo |
|---|---|
| `ValorarStandModal` | `src/components/ValorarStandModal.tsx` (con `useValorarStand`) |
| `submitStandRating` | `src/domain/gamification/submitStandRating.ts` |
| `RatingRepository` | `src/database/RatingRepository.ts`, usado a través de `GamificationRepository` |
| SQLite local | Tablas `stand_ratings`, `user_achievements` y `ranking_cache` |
| `syncGamification` | `src/domain/gamification/syncGamification.ts`, lanzado por `GamificationProvider` |
| Supabase | `src/sync/supabaseGamificationRemote.ts` (`uploadStandRatings`, `downloadStandRanking`) |
