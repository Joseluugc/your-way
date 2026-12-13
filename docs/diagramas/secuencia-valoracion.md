# Secuencia: valorar un stand sellado

Diagrama de secuencia de la valoración de un stand (TASK-76, Spec 14b, US-14b.2). Va en el **Anexo II** de la memoria.

Está dibujado en UML con Visual Paradigm Online y exportado a [`secuencia-valoracion.png`](secuencia-valoracion.png) (escala 200 %, borde 160 para que la marca de agua del plan gratuito no tape nada). No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.

![Secuencia de la valoración de un stand sellado](secuencia-valoracion.png)

**Pie de figura:** *Figura X. Diagrama de secuencia de la valoración de un stand sellado: se comprueba y se guarda en una transacción de SQLite, sin red, y se sincroniza después con Supabase si hay conexión.*

## Cómo leerlo

- Cada **línea de vida** es un participante, con la notación `:Tipo`, y el tiempo avanza hacia abajo. Los rectángulos estrechos son **barras de activación**: el participante está ejecutando.
- Tipos de mensaje:
  - Línea continua con **punta llena**: llamada síncrona.
  - Línea continua con **punta abierta**: mensaje asíncrono (la acción del asistente y los `publish` al bus de eventos).
  - Línea **discontinua**: respuesta.
- Los mensajes van numerados para enlazarlos con la tabla de pasos.
- Los **autoenvíos** (9, 17, 24 y 28) son comprobaciones o llamadas del participante a sí mismo.
- El fragmento **`alt`** separa el rechazo (`RatingError`) de la valoración guardada. Dentro, un **`opt`** registra el nivel de «Crítico de stands» solo si hay uno nuevo, y otro **`opt [hay conexión]`** contiene la sincronización.
- La transacción va del mensaje 4 (`withTransaction`) a su respuesta, el 20 (`COMMIT`). Una nota lo indica.

## Cambios respecto a la versión en Mermaid

- **Rechazo.** El Mermaid no mostraba qué pasa si `assertCanRate` falla. Ahora hay un `alt`: `RatingError` (`SCORE_OUT_OF_RANGE`, `STAND_NOT_STAMPED`, `ALREADY_RATED`), la transacción hace ROLLBACK y el modal enseña el error.
- **«Sin conexión».** Era un operando de `alt` con un autoenvío de `syncGamification`, pero sin red no se llama a `syncGamification`: `sincronizar()` solo la lanza si hay conexión. Ahora es un `opt [hay conexión]`, y lo que pasa sin red queda en una nota.
- **`:GamificationProvider`.** Es quien llama al caso de uso (`useCases.submitStandRating`) y, al terminar, a `sincronizar()`. La nota «GamificationProvider llama a sincronizar()» pasa a ser un mensaje.
- **`:GamificationRepository`.** Es el adaptador del puerto `GamificationRepositoryPort` (delega las valoraciones en `RatingRepository`). `syncGamification` también escribe a través de él (`replaceRankingCache`, `markSynced`), no directamente en SQLite.
- **Bus de eventos.** La nota de los eventos publicados pasa a mensajes asíncronos hacia `:EventBus`.
- **Subida.** Además de `stand_ratings`, `syncGamification` sube el logro de «Crítico de stands» que se haya guardado (`user_achievements`).

## Pasos

| Pasos | Qué ocurre | Dónde |
|---|---|---|
| 1–3 | El asistente elige las estrellas y pulsa «Enviar». `useValorarStand.enviar` llama al caso de uso a través de `GamificationProvider`. | `ValorarStandModal`, `useValorarStand`, `GamificationProvider` (`useCases`) |
| 4–9 | **Escritura local primero**: en una sola transacción se leen el sello y la valoración previa y `assertCanRate` comprueba que las estrellas son un entero de 1 a 5, que hay sello y que no se había valorado. | `submitStandRating`, `GamificationRepository`, `domain/gamification/rating.ts` |
| 10–12 | **Rechazo**: `RatingError` deshace la transacción y el modal muestra el mensaje. No queda nada guardado. | `useValorarStand`, `ValorarStandModal` |
| 13–14 | Se guarda la valoración con `synced = 0`. Un `UNIQUE (user_id, stand_id)` por otra valoración simultánea se convierte en `ALREADY_RATED`. | `RatingRepository.insertRating` |
| 15–19 | Se calcula el porcentaje de stands activos valorados y, si se alcanza un nivel nuevo de «Crítico de stands», se guarda en `user_achievements` con `synced = 0`. Valorar no da XP (Spec 17). | `domain/gamification/criticoStands.ts` (`nivelesNuevos`) |
| 20 | Fin de la transacción. | `GamificationRepository.withTransaction` |
| 21–22 | Fuera de la transacción se publican `StandRatingSubmitted` y, por cada nivel nuevo, `HapticFeedbackRequested` (vibración) y `RecompensaConseguida` (aviso flotante). | bus de eventos, `AvisosRecompensaProvider` |
| 23–26 | `GamificationProvider` pide sincronizar y devuelve el resultado. El modal se cierra y el pasaporte se actualiza al momento: `usePassport` escucha los cambios de `stand_ratings` en SQLite. El ranking también, porque `SqliteRankingProjection` suma las valoraciones propias con `synced = 0`. | `usePassport`, `SqliteRankingProjection` |
| — | Sin conexión, `sincronizar()` no hace nada y las filas siguen con `synced = 0` hasta la siguiente sincronización (al recuperar la red, al montar o tras otro sello o valoración). | `GamificationProvider` |
| 27–31 | Con conexión, `syncGamification` comprueba la sesión y baja primero: la RPC `ranking_stands` devuelve la media de cada stand y se guarda en `ranking_cache`. Bajar antes de subir evita que un rechazo deje el móvil sin los datos remotos. | `syncGamification`, `supabaseGamificationRemote.downloadStandRanking` |
| 32–34 | Después sube las filas pendientes con `upsert` e `ignoreDuplicates` (`stand_ratings` con `onConflict user_id, stand_id`; `user_achievements` por `id`). La RLS de `stand_ratings` (Spec 14a) solo acepta la valoración propia de un miembro del evento y no permite `UPDATE` ni `DELETE`; `evento_id` lo fija un trigger. Las confirmadas y las descartadas (`42501`, `23514`) quedan con `synced = 1`; un `23503` o un fallo de red las deja pendientes. | `supabaseGamificationRemote` (`uploadStandRatings`, `uploadUserAchievements`) |

## Participantes

| Participante | Archivo |
|---|---|
| Asistente | Miembro del evento con el stand sellado (pasaporte o escáner tras el sello) |
| `:ValorarStandModal` | `src/components/ValorarStandModal.tsx` (con `src/hooks/useValorarStand.ts`) |
| `:GamificationProvider` | `src/providers/GamificationProvider.tsx` (`useCases.submitStandRating`, `sincronizar`) |
| `:submitStandRating` | `src/domain/gamification/submitStandRating.ts` |
| `:EventBus` | `src/domain/events/eventBus.ts` |
| `:GamificationRepository` | `src/database/GamificationRepository.ts`, que delega en `src/database/RatingRepository.ts` |
| `:SQLite local` | Tablas `stand_ratings`, `user_achievements` y `ranking_cache` |
| `:syncGamification` | `src/domain/gamification/syncGamification.ts` |
| `:Supabase` | `src/sync/supabaseGamificationRemote.ts` (`downloadStandRanking`, `uploadStandRatings`, `uploadUserAchievements`) |
