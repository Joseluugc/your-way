# Casos de uso: gestión del evento

Diagrama de casos de uso del **Organizador** (`ADMIN`) y del **Staff** (`STAFF`) de un evento (TASK-72). Va en el **Anexo I** de la memoria. La imagen exportada es [`casos-uso-gestion.png`](casos-uso-gestion.png).

```mermaid
flowchart LR
    ORG["Organizador<br/>«ADMIN»"]
    STF["Staff<br/>«STAFF»"]

    subgraph SIS["Your Way: gestión del evento"]
        direction TB

        subgraph SOLO_ORG["Solo el organizador"]
            direction TB
            UC1(["Crear evento<br/>(aforo global y plano)"])
            UC2(["Editar aforo y plano"])
            UC3(["Asignar roles a los miembros"])
            UC4(["Abrir evento"])
            UC5(["Finalizar evento"])
            UC6(["Ver la valoración del evento"])
            UC18(["Generar códigos y QR"])
        end

        subgraph COMPARTIDOS["Organizador y staff"]
            direction TB
            UC7(["Dibujar salas"])
            UC8(["Crear y editar stands"])
            UC9(["Borrar stands y salas"])
            UC10(["Asignar expositor al stand"])
            UC11(["Asignar pegatina NFC al stand"])
            UC12(["Configurar logros"])
            UC13(["Configurar reto del stand"])
            UC14(["Configurar premios de salida"])
            UC15(["Controlar puertas"])
            UC16(["Entregar premio de salida"])
            UC17(["Leer pulsera NFC"])
        end
    end

    ORG --- SOLO_ORG
    ORG --- COMPARTIDOS
    STF --- COMPARTIDOS

    UC1 -. "«include»" .-> UC18
    UC15 -. "«include»" .-> UC17
    UC16 -. "«include»" .-> UC17
    UC9 -. "«extend»<br/>solo en preparación" .-> UC8
    UC12 -. "«extend»" .-> UC8
    UC12 -. "«extend»" .-> UC7
    UC13 -. "«extend»" .-> UC8
    UC11 -. "«extend»" .-> UC8

    classDef actor fill:#fff,stroke:#333,stroke-width:1px
    classDef uc fill:#eef4ff,stroke:#3a5ba0
    class ORG,STF actor
    class UC1,UC2,UC3,UC4,UC5,UC6,UC7,UC8,UC9,UC10,UC11,UC12,UC13,UC14,UC15,UC16,UC17,UC18 uc
```

**Pie de figura:** *Figura X. Casos de uso de la gestión del evento: el Organizador (`ADMIN`) y el Staff (`STAFF`).*

## Cómo leerlo

Mermaid no tiene un tipo de diagrama de casos de uso, así que se dibuja con un `flowchart`:

- Los **actores** son los recuadros de la izquierda.
- Los **casos de uso** son las elipses.
- El recuadro exterior es el **límite del sistema**.
- La línea de un actor a un grupo une al actor con todos los casos de ese grupo.
- El **Organizador** está unido a los dos grupos: puede hacer todo lo que hace el Staff.

## Actores

| Actor | Quién es en la app |
|---|---|
| **Organizador** (`ADMIN`) | Cuenta con rol global `ADMIN` que crea el evento (`eventos.organizador_id`). No es miembro de su evento: no tiene pulsera ni pasaporte. Solo tiene un evento activo a la vez (`eventos_un_activo_por_admin`). |
| **Staff** (`STAFF`) | Miembro del evento con `evento_miembros.rol = 'STAFF'`. Entra con el código de staff (`codigo_staff`), que ya funciona con el evento en preparación. |

## Casos de uso

| Caso de uso | Actor | Dónde está en la app | Notas |
|---|---|---|---|
| Crear evento | Organizador | `CreateEventScreen` | Aforo global obligatorio (1–2 147 483 647) y plano opcional (JPEG/PNG/WebP, ≤ 5 MiB). Se puede crear sin red. Incluye **generar códigos y QR**: `codigo` para asistentes y `codigo_staff` para el staff. |
| Editar aforo y plano | Organizador | `EditEventScreen`, desde Resumen | `puedeEditarConfiguracionEvento`: solo el organizador y con el evento sin finalizar. |
| Asignar roles a los miembros | Organizador | Pestaña «Miembros» (`MiembrosScreen`) | `STAFF`, `ATTENDEE`, `VIP` o `EXHIBITOR`. Requiere red. |
| Abrir evento | Organizador | Resumen, botón «Abrir evento» | RPC `abrir_evento`. Requiere red. No tiene vuelta atrás. |
| Finalizar evento | Organizador | Resumen, botón «Finalizar evento» | RPC `finalizar_evento`. Requiere red. Saca a todos los miembros y los códigos dejan de servir. |
| Ver la valoración del evento | Organizador | Resumen | Media de las `event_ratings` del evento (Spec 14a). |
| Dibujar salas | Ambos | Mapa | Polígono de 3 a 20 vértices, sin solapes (Spec 12). |
| Crear y editar stands | Ambos | Mapa | La sala del stand se calcula con punto en polígono (`asignarSalaDeStand`). |
| Borrar stands y salas | Ambos | Ficha del mapa | **Extiende** a «Crear y editar stands». Solo con el evento **en preparación** (RPC `borrar_stand`/`borrar_sala`, con red). El Staff solo puede borrar lo que creó. |
| Asignar expositor al stand | Ambos | `SelectorExpositor` | Un miembro `EXHIBITOR` pasa a ser `stands.owner_id`. Requiere red. |
| Asignar pegatina NFC al stand | Ambos | Ficha del stand (`EtiquetaNfcEstand`) | **Extiende** a «Crear y editar stands». Funciona sin red (Spec 16). |
| Configurar logros | Ambos | `EditorLogros`, dentro de los formularios de stand y sala | **Extiende** a stands y salas. No dan XP (TASK-41). |
| Configurar reto del stand | Ambos | `EditorRetoModal` | **Extiende** a «Crear y editar stands». Cuestionario o minijuego (Spec 13). El `EXHIBITOR` dueño también puede editarlo, pero queda fuera de este diagrama. |
| Configurar premios de salida | Ambos | Resumen, «Premios de salida» (`EditorTramosModal`) | Tramos de porcentaje y premio (TASK-44). |
| Controlar puertas | Ambos | Pestaña «Puertas» (`DoorAccessScreen`) | **Incluye** «Leer pulsera NFC» (`readWristband`). |
| Entregar premio de salida | Ambos | Ruta `salida` (`SalidaPremioScreen`), desde Puertas | **Incluye** «Leer pulsera NFC». RPC `consultar_premio` y `entregar_premio`. Requiere red. Una sola entrega por persona y evento. |

Todos los casos compartidos los autoriza `puede_gestionar_evento` (o `controla_puertas` en las puertas): el `STAFF` del evento o el `ADMIN` organizador, con el evento **sin finalizar**.
