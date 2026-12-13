# Estados de sincronización de una fila

Diagrama de estados de una fila local en el modelo *offline-first* (TASK-68). Va en el **Anexo II** de la memoria. La imagen exportada es [`estados-sincronizacion.png`](estados-sincronizacion.png).

Toda escritura va primero a SQLite y la interfaz no espera a la red. La fila queda **pendiente** hasta que `SyncProvider` la sube: al montar la app, al recuperar la conexión (`useNetworkState` de `expo-network`) o tras una acción que pide sincronizar (un sello, una valoración, una entrada en puertas).

Está dibujado en UML con Visual Paradigm Online y exportado a [`estados-sincronizacion.png`](estados-sincronizacion.png) (escala 200 %, borde 160 para que la marca de agua del plan gratuito no tape nada). No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.

![Estados de sincronización de una fila](estados-sincronizacion.png)

**Pie de figura:** *Figura X. Diagrama de estados de sincronización de una fila local: pendiente, sincronizada o rechazada, con reintento ante fallos de red.*

## Cómo leerlo

- Las **flechas** son transiciones con la notación `evento [guarda] / efecto`. `bajada` es la bajada incremental que trae esa fila del servidor; `sincronizar()`, cualquier ocasión en que `SyncProvider` sincroniza.
- El **rombo** tras el estado inicial es un pseudoestado de elección: la fila nace pendiente si se escribe en el móvil y sincronizada si llega en la bajada.
- El compartimento bajo el nombre de cada estado guarda sus **transiciones internas** y sus acciones `entry` y `do`:
  - Editar una fila pendiente no la saca de Pendiente.
  - La bajada no pisa una fila pendiente (`shouldApplyRemote`), pero sí actualiza una sincronizada.
  - Subiendo dura lo que dura la llamada (`do`).
- Las salidas de **Subiendo** no llevan evento: son transiciones de finalización que se disparan al acabar la llamada, según su resultado.
- Las **notas** dicen cómo se marca cada estado en SQLite y qué errores son definitivos.

## Cambios respecto a la versión en Mermaid

- **Dos estados iniciales.** Había dos en la misma región, y UML solo admite uno. Ahora hay un inicial seguido de una elección.
- **Estados finales.** Sincronizada y Rechazada iban al estado final sin evento, así que se habrían cerrado nada más llegar. Se quitan: una fila sincronizada puede volver a editarse, y una rechazada se queda así.
- **Autotransición de Sincronizada.** «La bajada trae una versión más nueva» pasa a ser una transición interna. La nota de Pendiente («la bajada nunca la pisa») pasa a ser otra transición interna, en Pendiente.
- **El `23505` no siempre confirma.** En pulseras y pegatinas es un rechazo definitivo (UID en uso, una pulsera por miembro, otra pegatina en el estand). En eventos deja la fila pendiente. Solo en leads confirma. Las guardas son ahora «aceptada o ya estaba arriba», «error temporal» y «rechazo definitivo», y la nota da el detalle.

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
| Pendiente → Subiendo | `sincronizar() [hay sesión y red]` (`ensureSession()`) | Sin sesión, la sincronización se omite y la fila sigue pendiente. |
| Subiendo → Sincronizada | `[aceptada o ya estaba arriba]` | Respuesta correcta, o la fila ya estaba arriba (`ON CONFLICT DO NOTHING`, o un `23505` en leads): se confirma. |
| Subiendo → Pendiente | `[sin red, 23503 u otro error temporal]` | Reintento en la siguiente sincronización. `23503` (clave ajena) significa que la fila padre aún no ha subido; por eso `SyncProvider` sube primero los eventos, después el mapa y, tras él, pegatinas de estand, accesos y pulseras; en gamificación, los sellos antes que el resto. |
| Subiendo → Rechazada | `[rechazo definitivo]`: `42501` (RLS) o `23514` (`CHECK`); en pulseras y pegatinas también `23505` | Descarte definitivo; en pulseras y pegatinas el motivo queda en `nfc_tags.rechazo` (`DESCARTABLES` en `syncPulseras`, `syncLeads`, `syncAccesos`; `UploadResult.discarded` en `syncGamification`). |
| Sincronizada → Pendiente | Edición local | Vuelve a la cola con la nueva versión. Las valoraciones, sellos e intentos son inmutables y no pasan por aquí. |
| Pendiente → Rechazada (bajada) | El servidor ya da ese UID a otra persona | Solo en pulseras: `bajarPulseras` anula la vinculación propia pendiente con `PULSERA_DE_OTRO` para que «Mi pulsera» avise. |

## Casos particulares

- **Conflicto:** gana la fila local pendiente. La bajada no aplica una fila remota sobre una local pendiente (`shouldApplyRemote` en `domain/sync/mergeRemoteEvento.ts`); cuando la local sube, el servidor tiene la última palabra en la siguiente bajada.
- **Eventos:** un `23505` por `eventos_un_activo_por_admin` deja la fila **pendiente** y avisa en el Resumen; si es por un código repetido, se regeneran los códigos y se reintenta (`sync/eventosSync.ts`). El plano lleva su propio estado (`mapa_sync_status`): el evento no pasa a sincronizado hasta que la fila remota y la imagen están confirmadas.
- **Mapa:** un error al subir stands, salas, retos, logros o tramos interrumpe esa sincronización y todas siguen `PENDING` para el siguiente intento. Un `23505` de un tramo de premio lo deja `PENDING` sin bloquear el resto.
- **Intentos de reto:** un intento en curso (`en_curso = 1`) no se sube; solo los cerrados.
- **Lo que nunca se encola:** unirse, abandonar, abrir y finalizar el evento, gestionar miembros, borrar stands y salas, el perfil y la entrega de premios van por RPC o con red, y fallan en el momento si no la hay. No pasan por estos estados.
