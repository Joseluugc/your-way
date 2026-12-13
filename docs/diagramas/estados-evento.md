# Estados del evento

Diagrama de estados del ciclo de vida de un evento (TASK-72). Va en el **Anexo II** de la memoria.

Está dibujado en UML con Visual Paradigm Online y exportado a [`estados-evento.png`](estados-evento.png) (escala 200 %, borde 80 para que la marca de agua del plan gratuito no tape nada). No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.

![Estados del evento](estados-evento.png)

**Pie de figura:** *Figura X. Diagrama de estados del evento: fases (en preparación, abierto, finalizado) y bloqueo de uniones al alcanzar el aforo global.*

## Cómo leerlo

- Los **círculos negros** son pseudoestados iniciales y el círculo con borde es el estado final.
- Las **flechas** son transiciones con la notación `evento [guarda] / efecto`. `/ crear evento` solo lleva efecto: es la creación del evento.
- **Activo** es un estado compuesto con dos **regiones ortogonales**, separadas por la línea discontinua. El evento está a la vez en una fase y en un nivel de ocupación, y al entrar en Activo arranca cada región desde su estado inicial:
  - **Fase:** en preparación o abierto. La guarda `eventos.abierto_at` (`domain/eventos/faseEvento.ts`).
  - **Ocupación:** con plazas o con el aforo completo. Compara los miembros activos de `evento_miembros` con `eventos.aforo_global`.
- `finalizar_evento()` sale del borde de Activo: se dispara desde cualquier subestado y abandona las dos regiones.
- El compartimento bajo el nombre de **Con plazas** y **Aforo completo** guarda **transiciones internas**: `unirse_a_evento()` se atiende sin salir del estado (alta o rechazo con `aforo_completo`).
- Los cambios de ocupación son **eventos de cambio** `when(...)`: se disparan cuando la condición pasa a ser cierta, sea cual sea la causa (una unión, un miembro que abandona o el organizador que cambia `aforo_global`).
- Las **notas** van unidas con línea discontinua al estado que explican.

## Cambios respecto a la versión en Mermaid

- Fase y Ocupación eran dos estados compuestos anidados dentro de Activo. En UML las regiones concurrentes son particiones del mismo estado compuesto, separadas por una línea discontinua: se dibujan así.
- La transición inicial llevaba el texto «el organizador crea el evento» como si fuera un disparador. Ahora es un efecto (`/ crear evento`).
- Las transiciones `ConPlazas → ConPlazas` y `AforoCompleto → AforoCompleto` con `unirse_a_evento()` eran autotransiciones; son transiciones internas, porque no se sale del estado.
- «miembros activos = aforo_global» y «un miembro abandona o se amplía el aforo» pasan a eventos de cambio `when(...)`. Así cubren también que el organizador **baje** el aforo por debajo de los miembros que ya hay, que antes no salía.

## Estados

| Estado | Columnas | Qué se permite |
|---|---|---|
| **En preparación** | `abierto_at IS NULL`, `finalizado_at IS NULL` | Solo se une el staff, con `codigo_staff`. Con el código de asistentes, `unirse_a_evento` responde `en_preparacion`. Staff y organizador montan el evento: salas, stands, logros, retos y premios. Borrar stands y salas solo se puede en esta fase. |
| **Abierto** | `abierto_at` fijado, `finalizado_at IS NULL` | Se une cualquiera con `codigo` (entra como `ATTENDEE`) o `codigo_staff` (entra como `STAFF`). Se sigue configurando todo menos borrar stands y salas. |
| **Finalizado** | `finalizado_at` fijado | `unirse_a_evento` responde `finalizado`. Todos los miembros salen (`evento_miembros.deleted_at`) y se liberan sus pulseras (0025). `puede_gestionar_evento` deja de autorizar. El organizador ya puede crear otro evento. |
| **Con plazas** | miembros activos < `aforo_global` | Las uniones se aceptan. |
| **Aforo completo** | miembros activos ≥ `aforo_global` | `unirse_a_evento` rechaza a los nuevos con `aforo_completo` (`EVENTO_AFORO_COMPLETO`). Quien ya es miembro recibe `ya_miembro` y no se ve afectado. |

## Transiciones

| Transición | Disparador | Quién | Condiciones |
|---|---|---|---|
| → Activo (En preparación, Con plazas) | Crear el evento | Organizador | Se crea en el móvil, sin red, y se sube con `syncEventos`. Nace con `abierto_at = NULL`. |
| En preparación → Abierto | RPC `abrir_evento` | Solo el organizador | Requiere red. Antes se sincroniza el evento. No hay vuelta atrás. |
| Activo → Finalizado | RPC `finalizar_evento` | Solo el organizador | Requiere red. Se puede finalizar **desde cualquier fase**, también en preparación: el botón se ve siempre en el Resumen. |
| Con plazas → Aforo completo | `when(miembros activos ≥ aforo_global)`: una unión llega al aforo o el organizador lo baja | — | El organizador (`ADMIN`) no cuenta en el aforo. El staff sí, porque es miembro. |
| Aforo completo → Con plazas | `when(miembros activos < aforo_global)`: un miembro abandona (`abandonar_evento`) o el organizador amplía `aforo_global` (`EditEventScreen`) | Miembro u organizador | — |

La comprobación del aforo está en el servidor (`unirse_a_evento`, con `FOR UPDATE` sobre el evento). Así dos uniones a la vez no pueden pasarse del aforo. Se aplica en las dos fases: con el evento en preparación también cuenta el staff que se va uniendo.
