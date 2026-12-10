# Estados del evento

Diagrama de estados del ciclo de vida de un evento (TASK-72). Va en el **Anexo II** de la memoria. La imagen exportada es [`estados-evento.png`](estados-evento.png).

```mermaid
stateDiagram-v2
    direction LR

    [*] --> Activo : el organizador crea el evento

    state "Activo (finalizado_at = NULL)" as Activo {
        state "Fase" as Fase {
            state "En preparación" as EnPreparacion
            state "Abierto" as Abierto

            [*] --> EnPreparacion
            EnPreparacion --> Abierto : abrir_evento()
        }
        --
        state "Ocupación" as Ocupacion {
            state "Con plazas" as ConPlazas
            state "Aforo completo" as AforoCompleto

            [*] --> ConPlazas
            ConPlazas --> ConPlazas : unirse_a_evento() / alta
            ConPlazas --> AforoCompleto : miembros activos = aforo_global
            AforoCompleto --> AforoCompleto : unirse_a_evento() / aforo_completo
            AforoCompleto --> ConPlazas : un miembro abandona o se amplía el aforo
        }
    }

    Activo --> Finalizado : finalizar_evento()
    Finalizado --> [*]

    note right of EnPreparacion
        abierto_at = NULL
        Solo sirve codigo_staff
        (con codigo responde en_preparacion).
        Se pueden borrar stands y salas.
    end note

    note right of Abierto
        abierto_at fijado. Irreversible.
        Sirven codigo y codigo_staff.
        Ya no se borran stands ni salas.
    end note

    note right of Finalizado
        finalizado_at fijado.
        Los miembros salen del evento.
        Los códigos no sirven (finalizado).
        No se gestiona nada más.
    end note
```

**Pie de figura:** *Figura X. Diagrama de estados del evento: fases (en preparación, abierto, finalizado) y bloqueo de uniones al alcanzar el aforo global.*

## Cómo leerlo

El estado **Activo** tiene dos regiones **concurrentes**, separadas por la línea discontinua. El evento está a la vez en una fase y en un nivel de ocupación:

- **Fase:** en preparación o abierto. La guarda `eventos.abierto_at` (`domain/eventos/faseEvento.ts`).
- **Ocupación:** con plazas o con el aforo completo. Se calcula en cada unión comparando los miembros activos de `evento_miembros` con `eventos.aforo_global`.

## Estados

| Estado | Columnas | Qué se permite |
|---|---|---|
| **En preparación** | `abierto_at IS NULL`, `finalizado_at IS NULL` | Solo se une el staff, con `codigo_staff`. Con el código de asistentes, `unirse_a_evento` responde `en_preparacion`. Staff y organizador montan el evento: salas, stands, logros, retos y premios. Borrar stands y salas solo se puede en esta fase. |
| **Abierto** | `abierto_at` fijado, `finalizado_at IS NULL` | Se une cualquiera con `codigo` (entra como `ATTENDEE`) o `codigo_staff` (entra como `STAFF`). Se sigue configurando todo menos borrar stands y salas. |
| **Finalizado** | `finalizado_at` fijado | `unirse_a_evento` responde `finalizado`. Todos los miembros salen (`evento_miembros.deleted_at`). `puede_gestionar_evento` deja de autorizar. El organizador ya puede crear otro evento. |
| **Con plazas** | miembros activos < `aforo_global` | Las uniones se aceptan. |
| **Aforo completo** | miembros activos ≥ `aforo_global` | `unirse_a_evento` rechaza a los nuevos con `aforo_completo` (`EVENTO_AFORO_COMPLETO`). Quien ya es miembro recibe `ya_miembro` y no se ve afectado. |

## Transiciones

| Transición | Disparador | Quién | Condiciones |
|---|---|---|---|
| → Activo (En preparación, Con plazas) | Crear el evento | Organizador | Se crea en el móvil, sin red, y se sube con `syncEventos`. Nace con `abierto_at = NULL`. |
| En preparación → Abierto | RPC `abrir_evento` | Solo el organizador | Requiere red. Antes se sincroniza el evento. No hay vuelta atrás. |
| Activo → Finalizado | RPC `finalizar_evento` | Solo el organizador | Requiere red. Se puede finalizar **desde cualquier fase**, también en preparación: el botón se ve siempre en el Resumen. |
| Con plazas → Aforo completo | Una unión hace que los miembros activos lleguen a `aforo_global` | — | El organizador (`ADMIN`) no cuenta en el aforo. El staff sí, porque es miembro. |
| Aforo completo → Con plazas | Un miembro abandona (`abandonar_evento`) o el organizador amplía `aforo_global` (`EditEventScreen`) | Miembro u organizador | — |

La comprobación del aforo está en el servidor (`unirse_a_evento`, con `FOR UPDATE` sobre el evento). Así dos uniones a la vez no pueden pasarse del aforo. Se aplica en las dos fases: con el evento en preparación también cuenta el staff que se va uniendo.
