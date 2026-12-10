# Secuencia: sincronización al recuperar la red

Diagrama de secuencia de lo que ocurre cuando el móvil vuelve a tener conexión (TASK-78, Spec 07 y Spec 15). Va en el **Anexo II** de la memoria. La imagen exportada es [`secuencia-sincronizacion.png`](secuencia-sincronizacion.png).

La app es *offline-first*: todo se escribe antes en SQLite y se marca como pendiente. Al volver la red, cada módulo sube sus filas pendientes y baja solo lo que cambió desde su último cursor. Una fila local pendiente nunca la sobrescribe la versión del servidor.

```mermaid
sequenceDiagram
    autonumber
    participant N as expo-network<br/>(useNetworkState)
    participant SP as SyncProvider
    participant GP as GamificationProvider
    participant SE as syncEventos
    participant SPu as syncPulseras
    participant SL as syncLeads
    participant SG as syncGamification
    participant L as SQLite local
    participant SB as Supabase

    N-->>SP: isConnected pasa de false a true
    N-->>GP: isConnected pasa de false a true
    SP->>SP: requestSync()

    rect rgba(238, 244, 255, 0.6)
        Note over SE,SB: Eventos: una sola ejecución a la vez (si llega otra petición, se repite al terminar)
        SP->>SE: syncEventos(db)
        SE->>SB: ensureSession()
        alt Sin sesión
            SB-->>SE: false
            Note over SE: No sube ni baja nada, las filas siguen pending
        else Con sesión
            SE->>L: Lee el cursor de eventos en local_sync_state
            SE->>SB: SELECT eventos WHERE updated_at > cursor<br/>ORDER BY updated_at (páginas de 1.000)
            SB-->>SE: filas cambiadas
            loop Cada fila remota
                SE->>L: SELECT sync_status de la fila local
                alt La local está pending
                    Note over SE,L: Regla de conflicto: gana la local hasta que se suba
                else No existe o está synced
                    SE->>L: INSERT … ON CONFLICT DO UPDATE (synced)
                end
            end
            SE->>L: Guarda el nuevo cursor en local_sync_state
            SE->>SB: upsert de cada evento pending (sin updated_at)
            SB-->>SE: OK, o 23505 si el ADMIN ya tiene otro evento activo
            SE->>L: OK → synced · 23505 → sigue pending y se avisa en el Resumen
        end
        SE-->>SP: resultado
    end

    Note over SP,SB: Después: mapa (stands, salas, retos, logros y tramos), pegatinas de estand y, en STAFF/ADMIN, accesos de las puertas

    par Pulseras (tras el mapa)
        SP->>SPu: syncPulserasPendientes(db, perfil)
        SPu->>L: nfc_tags propias con sync_status = pending
        SPu->>SB: Primero las liberaciones (UPDATE deleted_at)<br/>y después las vinculaciones (INSERT ON CONFLICT (id) DO NOTHING)
        SB-->>SPu: OK · 23505 / 42501 / 23514 · red o 23503
        SPu->>L: OK → synced · rechazo → borrada con su motivo en nfc_tags.rechazo · red → sigue pending
        SPu->>SB: Baja con el cursor nfc_tags:evento (updated_at|id)
        SPu->>L: Aplica cada página en una transacción, sin pisar filas pending
    and Contactos (en paralelo)
        SP->>SL: syncLeadsPendientes(db, perfil)
        SL->>L: leads con sync_status = pending
        SL->>SB: INSERT ON CONFLICT (id) DO NOTHING
        SB-->>SL: OK o 23505 → synced · 42501 / 23514 → se descarta · red → para y sigue pending
        SL->>SB: Baja con el cursor leads:evento y rpc contactos_de_mis_leads
        SL->>L: Guarda los leads y rellena contacto_*
    and Gamificación (lo lanza su propio proveedor)
        GP->>SG: syncGamification(contexto)
        SG->>SB: ensureSession() y bajada: sellos y logros propios,<br/>rpc ranking_stands y, al organizador, event_ratings
        SG->>L: INSERT OR IGNORE (no pisa lo local) y ranking_cache
        SG->>L: Filas con synced = 0: user_stamps, stand_ratings,<br/>event_ratings, reto_intentos cerrados, user_achievements
        SG->>SB: upsert con ignoreDuplicates (ON CONFLICT DO NOTHING)
        SB-->>SG: OK · 42501 / 23514 · red o 23503
        SG->>L: OK o rechazo → synced = 1 · red → sigue synced = 0
    end
```

## Pasos

| Paso | Qué ocurre | Dónde |
|---|---|---|
| 1–3 | `useNetworkState` de `expo-network` detecta que se ha recuperado la conexión. `SyncProvider` y `GamificationProvider` solo reaccionan al paso de desconectado a conectado; al iniciar sesión ya se sincroniza por otro camino. | `providers/SyncProvider.tsx`, `providers/GamificationProvider.tsx` (`useConexion`) |
| 4 | `syncEventos` serializa sus ejecuciones: si ya hay una en curso, marca que hay que repetir y devuelve la misma promesa. | `sync/eventosSync.ts` |
| 5–6 | Sin sesión guardada (`ensureSession()` devuelve `false`) no se sincroniza nada: no hay sesiones anónimas y las filas siguen pendientes. | `lib/supabase.ts` |
| 7–9 | Bajada incremental: se piden las filas con `updated_at` posterior al cursor guardado en `local_sync_state`, ordenadas y por páginas. El `updated_at` remoto lo fija un trigger del servidor. | `sync/eventosSync.ts` (`downloadChanges`) |
| 10–11 | **Regla de conflicto:** si la fila local está `pending`, la remota no la sobrescribe (`shouldApplyRemote`). La local gana hasta que se sube. | `domain/sync/mergeRemoteEvento.ts`, `database/eventQueries.ts` |
| 12 | Se guarda el cursor nuevo para que la próxima bajada empiece donde terminó esta. | `local_sync_state` |
| 13–15 | Subida de pendientes, fila a fila, sin enviar `updated_at`. Un `23505` por `eventos_un_activo_por_admin` deja la fila `pending` y avisa en el Resumen; por un código repetido se regeneran los códigos. | `sync/eventosSync.ts` (`uploadPending`) |
| 16 | `syncEventos` termina y, tras los eventos, van el mapa, las pegatinas de estand y los accesos, en ese orden, porque cada uno necesita que lo anterior ya exista en el servidor. | `domain/map/syncMapAndOccupancy.ts`, `sync/etiquetasEstandSync.ts`, `sync/accesosSync.ts` |
| 17–23 | Pulseras: primero las liberaciones y después las vinculaciones, por la RLS de la `0018`. Un rechazo deja la fila borrada con su motivo (`PULSERA_DE_OTRO`, `OTRA_PULSERA_ACTIVA`, `NO_PERMITIDA`…); la red o un `23503` la dejan pendiente. La bajada usa el cursor `<updated_at>|<id>` para no perder filas con la misma hora. | `domain/nfc/syncPulseras.ts`, `domain/sync/cursorBajada.ts` |
| 24–29 | Contactos, en paralelo a lo anterior: un `23505` confirma el lead (ya estaba subido), `42501`/`23514` lo descartan y, sin red, se para la cola. Después se bajan los propios y sus datos de contacto. | `domain/b2b/syncLeads.ts`, `sync/leadsSync.ts` |
| 30–36 | Gamificación: baja primero (para no quedarse sin el pasaporte remoto si la subida falla) y luego sube sellos, valoraciones, intentos de reto cerrados y logros. Las filas rechazadas por RLS o `CHECK` se marcan como sincronizadas para no bloquear la cola. También serializa sus ejecuciones. | `domain/gamification/syncGamification.ts`, `sync/supabaseGamificationRemote.ts` |

## Participantes

| Participante | Archivo |
|---|---|
| `expo-network` | `useNetworkState()`, usado en `SyncProvider` y en `hooks/useConexion.ts` |
| `SyncProvider` | `src/providers/SyncProvider.tsx` |
| `GamificationProvider` | `src/providers/GamificationProvider.tsx` |
| `syncEventos` | `src/sync/eventosSync.ts` |
| `syncPulseras` | `src/domain/nfc/syncPulseras.ts` (adaptador `src/sync/pulserasSync.ts`) |
| `syncLeads` | `src/domain/b2b/syncLeads.ts` (adaptador `src/sync/leadsSync.ts`) |
| `syncGamification` | `src/domain/gamification/syncGamification.ts` |
| SQLite local | `your-way-v2.db`: tablas con `sync_status`/`synced` y cursores en `local_sync_state` |
| Supabase | API REST con RLS y RPC (`contactos_de_mis_leads`, `ranking_stands`) |
