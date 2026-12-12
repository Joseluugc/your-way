# Estados de sincronización de una fila

Diagrama de estados de una fila local en el modelo *offline-first* (TASK-68). Va en el **Anexo II** de la memoria. La imagen exportada es [`estados-sincronizacion.png`](estados-sincronizacion.png).

Toda escritura va primero a SQLite y la interfaz no espera a la red. La fila queda **pendiente** hasta que `SyncProvider` la sube: al montar la app, al recuperar la conexión (`useNetworkState` de `expo-network`) o tras una acción que pide sincronizar (un sello, una valoración, una entrada en puertas).

```mermaid
---
config:
  layout: elk
---
stateDiagram-v2
    direction LR

    [*] --> Pendiente : se crea o edita en el móvil (con o sin red)
    [*] --> Sincronizada : llega en la bajada del servidor

    state "Pendiente" as Pendiente
    state "Subiendo" as Subiendo
    state "Sincronizada" as Sincronizada
    state "Rechazada" as Rechazada

    Pendiente --> Subiendo : hay sesión y red (al montar, al recuperar la red o tras una acción)
    Subiendo --> Sincronizada : upsert aceptado o 23505 (ya estaba en el servidor)
    Subiendo --> Pendiente : sin red, 23503 (falta la fila padre) u otro error
    Subiendo --> Rechazada : 42501 (RLS) o 23514 (CHECK)

    Sincronizada --> Pendiente : se edita o se borra en el móvil (deleted_at)
    Sincronizada --> Sincronizada : la bajada trae una versión más nueva

    Pendiente --> Rechazada : la bajada da la pulsera a otra persona (PULSERA_DE_OTRO)

    Sincronizada --> [*]
    Rechazada --> [*]

    note right of Pendiente
        sync_status = 'pending' / 'PENDING'
        o synced = 0.
        La bajada nunca la pisa
        (shouldApplyRemote).
    end note

    note right of Rechazada
        No se reintenta.
        Según la tabla: borrado lógico en local
        con su motivo en nfc_tags.rechazo,
        o se marca synced = 1 con un aviso.
    end note
```

**Pie de figura:** *Figura X. Diagrama de estados de sincronización de una fila local: pendiente, sincronizada o rechazada, con reintento ante fallos de red.*

## Estados

| Estado | Cómo se marca | Qué significa |
|---|---|---|
| **Pendiente** | `sync_status = 'pending'` (eventos, pulseras, pegatinas, leads, accesos), `'PENDING'` (stands, salas, retos, logros, tramos) o `synced = 0` (sellos, valoraciones, intentos, logros conseguidos) | Escrita en SQLite y aún no confirmada por el servidor. Se ve en la app desde el primer momento. |
| **Subiendo** | No se guarda: es la llamada en curso | `upsert` por `id` (o `INSERT … ON CONFLICT (id) DO NOTHING`), sin `updated_at` ni las columnas que fija un trigger del servidor (`evento_id`, `creado_por`). |
| **Sincronizada** | `'synced'`, `'SYNCED'` o `synced = 1` | El servidor tiene la misma versión. La bajada incremental (cursor `updated_at` en `local_sync_state`) puede sobrescribirla. |
| **Rechazada** | Borrado lógico en local (`deleted_at`, y el motivo en `nfc_tags.rechazo` para pulseras y pegatinas) o `synced = 1` con aviso en consola (gamificación) | El servidor no la admitirá nunca. Se saca de la cola para no bloquear las demás. |

## Transiciones

| Transición | Disparador | Detalle |
|---|---|---|
| → Pendiente | Crear, editar o borrar en el móvil | Siempre local primero. Borrar es lógico (`deleted_at`): no hay `DELETE` en Supabase. |
| → Sincronizada (bajada) | `syncEventos`, snapshot del mapa, `syncGamification`, `bajarPulseras`, `syncLeads`, `syncAccesos` | Bajada incremental ordenada por `updated_at` (y `id` en pulseras, pegatinas y leads, `domain/sync/cursorBajada.ts`). |
| Pendiente → Subiendo | Hay sesión (`ensureSession()`) y red | Sin sesión, la sincronización se omite y la fila sigue pendiente. |
| Subiendo → Sincronizada | Respuesta correcta o `23505` | Con `ON CONFLICT DO NOTHING` o un `23505`, la fila ya estaba arriba: se confirma. |
| Subiendo → Pendiente | Sin red, `23503` u otro error | Reintento en la siguiente sincronización. `23503` (clave ajena) significa que la fila padre aún no ha subido; por eso `SyncProvider` sube primero los eventos, después el mapa y, tras él, pegatinas de estand, accesos y pulseras; en gamificación, los sellos antes que el resto. |
| Subiendo → Rechazada | `42501` (RLS) o `23514` (`CHECK`) | Descarte definitivo (`DESCARTABLES` en `syncPulseras`, `syncLeads`, `syncAccesos`; `UploadResult.discarded` en `syncGamification`). |
| Sincronizada → Pendiente | Edición local | Vuelve a la cola con la nueva versión. Las valoraciones, sellos e intentos son inmutables y no pasan por aquí. |
| Pendiente → Rechazada (bajada) | El servidor ya da ese UID a otra persona | Solo en pulseras: `bajarPulseras` anula la vinculación propia pendiente con `PULSERA_DE_OTRO` para que «Mi pulsera» avise. |

## Casos particulares

- **Conflicto:** gana la fila local pendiente. La bajada no aplica una fila remota sobre una local pendiente (`shouldApplyRemote` en `domain/sync/mergeRemoteEvento.ts`); cuando la local sube, el servidor tiene la última palabra en la siguiente bajada.
- **Eventos:** un `23505` por `eventos_un_activo_por_admin` deja la fila **pendiente** y avisa en el Resumen; si es por un código repetido, se regeneran los códigos y se reintenta (`sync/eventosSync.ts`). El plano lleva su propio estado (`mapa_sync_status`): el evento no pasa a sincronizado hasta que la fila remota y la imagen están confirmadas.
- **Mapa:** un error al subir stands, salas, retos, logros o tramos interrumpe esa sincronización y todas siguen `PENDING` para el siguiente intento. Un `23505` de un tramo de premio lo deja `PENDING` sin bloquear el resto.
- **Intentos de reto:** un intento en curso (`en_curso = 1`) no se sube; solo los cerrados.
- **Lo que nunca se encola:** unirse, abandonar, abrir y finalizar el evento, gestionar miembros, borrar stands y salas, el perfil y la entrega de premios van por RPC o con red, y fallan en el momento si no la hay. No pasan por estos estados.
