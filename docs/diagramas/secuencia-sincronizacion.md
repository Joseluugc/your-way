# Secuencia: sincronización al recuperar la red

Diagrama de secuencia de lo que ocurre cuando el móvil vuelve a tener conexión (TASK-78, Spec 07 y Spec 15). Va en el **Anexo II** de la memoria.

Está dibujado en UML con Visual Paradigm Online y exportado a [`secuencia-sincronizacion.png`](secuencia-sincronizacion.png) (escala 200 %, borde 160 para que la marca de agua del plan gratuito no tape nada). No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.

La app es *offline-first*: todo se escribe antes en SQLite y se marca como pendiente. Al volver la red, cada módulo sube sus filas pendientes y baja solo lo que cambió desde su último cursor. Una fila local pendiente nunca la sobrescribe la versión del servidor.

![Secuencia de la sincronización al recuperar la red](secuencia-sincronizacion.png)

**Pie de figura:** *Figura X. Diagrama de secuencia de la sincronización al recuperar la red: SyncProvider sincroniza eventos, mapa y pulseras en cadena y, a la vez, los contactos; GamificationProvider sincroniza por su cuenta sellos, valoraciones, intentos y logros.*

## Cómo leerlo

- Cada **línea de vida** es un participante, con la notación `:Tipo`, y el tiempo avanza hacia abajo. Los rectángulos estrechos son **barras de activación**: el participante está ejecutando.
- Tipos de mensaje:
  - Línea continua con **punta llena**: llamada síncrona (el que llama espera la promesa).
  - Línea continua con **punta abierta**: mensaje asíncrono (el cambio de conexión que avisa `expo-network`).
  - Línea **discontinua**: respuesta.
- Los mensajes van numerados para enlazarlos con la tabla de pasos.
- Los **autoenvíos** (3, 5, 12, 14 y 36) son llamadas del participante a sí mismo o a funciones que no se detallan aquí (mapa, pegatinas y accesos).
- El fragmento **`par`** tiene tres operandos que se ejecutan a la vez: la cadena de `SyncProvider` (eventos → mapa → pulseras), los contactos y la gamificación.
- Dentro de los eventos, **`opt [ensureSession() devuelve true]`** contiene todo lo que necesita sesión y **`loop`** la bajada por páginas.
- Las **notas** aclaran lo que no es un mensaje: la serialización, la regla de conflicto, qué pasa sin sesión y el orden del mapa.

## Cambios respecto a la versión en Mermaid

- **Contactos en paralelo desde el principio.** En el Mermaid, pulseras y contactos iban juntos en un `par` *después* del mapa. En el código (`SyncProvider.requestSync`) solo las pulseras esperan a eventos, mapa, pegatinas y accesos; `syncLeadsPendientes` se lanza a la vez que `syncEventos`. Ahora el `par` envuelve todo y tiene tres operandos.
- **`ensureSession()` es un autoenvío.** No es una petición a Supabase: lee la sesión guardada (`supabase.auth.getSession()`). El `alt [Sin sesión]` que solo tenía una nota pasa a ser un `opt [ensureSession() devuelve true]`, y lo que pasa sin sesión queda en una nota.
- **Bajada por páginas en un `loop`.** El cursor se guarda en cada página, no al final. El antiguo `loop [Cada fila remota]` con un `alt` sin mensajes es una sola llamada, `applyRemoteEventos`, que aplica la página en una transacción; la regla de conflicto va en una nota.
- **Subida solo para un `ADMIN`.** `uploadPending` solo corre si `is_admin` es cierto y sube los eventos de esa cuenta. Se añaden el caso del código repetido (`reasignarCodigos`) y `syncEventMaps`, que sube y baja el plano.
- **Mensajes con nombre de función.** Donde el Mermaid describía la acción («Guarda los leads…»), ahora aparecen las funciones de los puertos (`pendientes`, `marcarSincronizada`, `rechazar`, `aplicarEtiquetasRemotas`, `markSynced`…), con las respuestas como mensajes discontinuos.

## Pasos

| Pasos | Qué ocurre | Dónde |
|---|---|---|
| 1–3 | `useNetworkState` de `expo-network` detecta que se ha recuperado la conexión. `SyncProvider` y `GamificationProvider` solo reaccionan al paso de desconectado a conectado; al iniciar sesión ya se sincroniza por otro camino. | `providers/SyncProvider.tsx`, `providers/GamificationProvider.tsx` (`useConexion`) |
| 4 | `syncEventos` serializa sus ejecuciones: si ya hay una en curso, marca que hay que repetir y devuelve la misma promesa. | `sync/eventosSync.ts` |
| 5 | Sin sesión guardada (`ensureSession()` devuelve `false`) no se sincroniza nada: no hay sesiones anónimas y las filas siguen pendientes. | `lib/supabase.ts` |
| 6–8 | Bajada incremental por páginas de 1.000: se piden las filas con `updated_at` posterior al cursor de `local_sync_state`, ordenadas. Cada página se aplica en una transacción y se guarda su cursor. **Regla de conflicto:** si la fila local está `pending`, la remota no la sobrescribe (`shouldApplyRemote`). | `sync/eventosSync.ts` (`downloadChanges`), `database/eventQueries.ts` (`applyRemoteEventos`), `domain/sync/mergeRemoteEvento.ts` |
| 9–11 | Si la sesión es de un `ADMIN`, subida de sus eventos pendientes, fila a fila, sin `updated_at` (lo fija un trigger). Un `23505` por `eventos_un_activo_por_admin` deja la fila `pending` y avisa en el Resumen; por un código repetido se regeneran los códigos. | `sync/eventosSync.ts` (`uploadPending`) |
| 12 | Se sube y se baja el plano del evento (bucket `event-maps`). Si falla, el evento sigue válido y el plano queda pendiente. | `sync/eventMapsSync.ts` |
| 13–14 | Con sesión, van el mapa, las pegatinas de estand y, en `STAFF`/`ADMIN`, los accesos de las puertas, en ese orden, porque cada uno necesita que lo anterior ya exista en el servidor. | `domain/map/syncMapAndOccupancy.ts`, `sync/etiquetasEstandSync.ts`, `sync/accesosSync.ts` |
| 15–24 | Pulseras, tras el mapa (bajan también las pegatinas de los estands). Primero las liberaciones y después las vinculaciones, por la RLS de la `0018`. Un `23505`, `42501` o `23514` deja la fila borrada con su motivo en `nfc_tags.rechazo`; la red o un `23503` la dejan pendiente. La bajada usa el cursor `<updated_at>\|<id>` y no pisa filas `pending`. | `domain/nfc/syncPulseras.ts`, `sync/pulserasSync.ts`, `domain/sync/cursorBajada.ts` |
| 25–34 | Contactos, a la vez que todo lo anterior: un `23505` confirma el lead (ya estaba subido), `42501`/`23514` lo descartan y, sin red, se para la cola. Después se bajan los propios y sus datos de contacto con la RPC `contactos_de_mis_leads`. | `domain/b2b/syncLeads.ts`, `sync/leadsSync.ts` |
| 35–44 | Gamificación, lanzada por su propio proveedor: baja primero (para no quedarse sin el pasaporte remoto si la subida falla) y luego sube sellos, valoraciones, intentos de reto cerrados y logros. Las filas rechazadas por RLS o `CHECK` se marcan como sincronizadas para no bloquear la cola. También serializa sus ejecuciones. | `domain/gamification/syncGamification.ts`, `sync/supabaseGamificationRemote.ts` |

## Participantes

| Participante | Archivo |
|---|---|
| `:expo-network` | `useNetworkState()`, usado en `SyncProvider` y en `hooks/useConexion.ts` |
| `:SyncProvider` | `src/providers/SyncProvider.tsx` (`requestSync`) |
| `:GamificationProvider` | `src/providers/GamificationProvider.tsx` |
| `:syncEventos` | `src/sync/eventosSync.ts` |
| `:syncPulseras` | `src/domain/nfc/syncPulseras.ts` (adaptador `src/sync/pulserasSync.ts`) |
| `:syncLeads` | `src/domain/b2b/syncLeads.ts` (adaptador `src/sync/leadsSync.ts`) |
| `:syncGamification` | `src/domain/gamification/syncGamification.ts` |
| `:SQLite local` | `your-way-v2.db`: tablas con `sync_status`/`synced` y cursores en `local_sync_state` |
| `:Supabase` | API REST con RLS y RPC (`contactos_de_mis_leads`, `ranking_stands`) |
