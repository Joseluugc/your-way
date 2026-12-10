# Casos de uso: miembros del evento

Diagrama de casos de uso del **Usuario sin evento** (`USER`), del **Asistente** (`ATTENDEE` y `VIP`) y del **Expositor** (`EXHIBITOR`) (TASK-76). Va en el **Anexo I** de la memoria, debajo del de gestión del evento. La imagen exportada es [`casos-uso-asistente.png`](casos-uso-asistente.png).

```mermaid
flowchart LR
    USR["Usuario sin evento<br/>«USER»"]
    ASI["Asistente / VIP<br/>«ATTENDEE» «VIP»"]
    EXP["Expositor<br/>«EXHIBITOR»"]

    subgraph SIS["Your Way: el evento desde el móvil del miembro"]
        direction TB

        subgraph SIN_EVENTO["Sin evento"]
            direction LR
            UC1(["Registrarse e iniciar sesión"])
            UC2(["Unirse a un evento<br/>(código o QR)"])
        end

        subgraph MIEMBRO["Miembro del evento"]
            direction TB
            UC3(["Vincular su pulsera"])
            UC4(["Sellar un stand"])
            UC5(["Superar el reto del stand<br/>(quiz o minijuego)"])
            UC6(["Escanear la pegatina de una sala"])
            UC7(["Consultar pasaporte y logros"])
            UC8(["Consultar el ranking de stands"])
            UC9(["Valorar un stand sellado"])
            UC10(["Valorar el evento"])
            UC11(["Intercambiar contactos"])
            UC12(["Consultar mapa y aforo"])
            UC13(["Abandonar el evento"])
            UC14(["Leer etiqueta NFC"])
        end

        subgraph SOLO_EXP["Solo el expositor"]
            direction LR
            UC15(["Configurar el reto de su stand"])
        end
    end

    SIN_EVENTO ~~~ MIEMBRO
    MIEMBRO ~~~ SOLO_EXP
    USR --- SIN_EVENTO
    ASI --- MIEMBRO
    EXP --- MIEMBRO
    EXP --- SOLO_EXP

    UC4 -. "«include»" .-> UC14
    UC6 -. "«include»" .-> UC14
    UC11 -. "«include»" .-> UC14
    UC5 -. "«extend»<br/>si el stand tiene reto" .-> UC4
    UC9 -. "«extend»<br/>tras el sello" .-> UC4

    classDef actor fill:#fff,stroke:#333,stroke-width:1px
    classDef uc fill:#eef4ff,stroke:#3a5ba0
    class USR,ASI,EXP actor
    class UC1,UC2,UC3,UC4,UC5,UC6,UC7,UC8,UC9,UC10,UC11,UC12,UC13,UC14,UC15 uc
```

**Pie de figura:** *Figura X. Casos de uso de los miembros del evento: el Usuario sin evento (`USER`), el Asistente (`ATTENDEE`, `VIP`) y el Expositor (`EXHIBITOR`).*

## Cómo leerlo

Se dibuja con un `flowchart`, igual que el diagrama de gestión del evento:

- Los **actores** son los recuadros de la izquierda.
- Los **casos de uso** son las elipses.
- El recuadro exterior es el **límite del sistema**.
- La línea de un actor a un grupo une al actor con todos los casos de ese grupo.
- Un usuario pasa de **Usuario sin evento** a **Asistente** o **Expositor** al unirse; el rol `VIP` o `EXHIBITOR` lo asigna después el organizador.
- El **Expositor** está unido a los dos grupos: hace todo lo que hace un asistente y, además, configura el reto de su stand.

## Actores

| Actor | Quién es en la app |
|---|---|
| **Usuario sin evento** (`USER`) | Cuenta con rol global `USER` que aún no pertenece a ningún evento. Solo ve la pantalla «Unirse a un evento». |
| **Asistente / VIP** (`ATTENDEE`, `VIP`) | Miembro del evento con `evento_miembros.rol` `ATTENDEE` o `VIP`. Pestañas: Pasaporte, Escáner, Mapa, Contactos y Perfil. El `VIP` además entra en las salas VIP. |
| **Expositor** (`EXHIBITOR`) | Miembro del evento con rol `EXHIBITOR`. Tiene las mismas pestañas que un asistente más «Mi stand». |

## Casos de uso

| Caso de uso | Actor | Dónde está en la app | Notas |
|---|---|---|---|
| Registrarse e iniciar sesión | Usuario sin evento | `LoginScreen` | Email y contraseña (Spec 08). La sesión se mantiene sin conexión. |
| Unirse a un evento | Usuario sin evento | `UnirseEventoScreen`, `EscanearQrEventoScreen` | Con el código de asistentes o escaneando el QR (Spec 09b). Requiere red. |
| Vincular su pulsera | Asistente, Expositor | «Mi pulsera» (`MiPulseraScreen`) | Graba en la pulsera un registro NDEF sin datos personales (Spec 15). También permite revincularla o liberarla. |
| Sellar un stand | Asistente, Expositor | Escáner (`ScannerScreen`) | **Incluye** «Leer etiqueta NFC»: la pegatina del stand (Spec 16). Funciona sin red. |
| Superar el reto del stand | Asistente, Expositor | `RetoStandScreen` | **Extiende** a «Sellar un stand» si tiene reto. Quiz (1 intento) o minijuego (3 intentos); si el stand tiene los dos, el asistente elige uno (Spec 17). |
| Escanear la pegatina de una sala | Asistente, Expositor | Escáner | **Incluye** «Leer etiqueta NFC». Da los logros de la sala, sin sello; las salas VIP no tienen logros (Spec 17). |
| Consultar pasaporte y logros | Asistente, Expositor | Pasaporte (`PassportScreen`) | Sellos, logros (también los bloqueados) e insignia «Crítico de stands» (Spec 14b, 17). |
| Consultar el ranking de stands | Asistente, Expositor | Pasaporte, «Stands mejor valorados» | Media bayesiana; cuenta al momento la valoración propia aún sin subir (Spec 14b). |
| Valorar un stand sellado | Asistente, Expositor | `ValorarStandModal` | **Extiende** a «Sellar un stand»: se ofrece tras el sello y desde las tarjetas selladas del pasaporte. De 1 a 5 estrellas, una vez por stand. Secuencia en el Anexo II. |
| Valorar el evento | Asistente, Expositor | Pasaporte, `ValorarEventoModal` | Estrellas y comentario de hasta 500 caracteres, una vez por evento. Tras la finalización se avisa en «Unirse» (Spec 14b). |
| Intercambiar contactos | Asistente, Expositor | Contactos (`ContactosScreen`) | **Incluye** «Leer etiqueta NFC»: la pulsera del otro miembro. Empresa y LinkedIn solo si él lo permite (Spec 15). |
| Consultar mapa y aforo | Asistente, Expositor | Mapa (`MapScreen`) | Semáforo de aforo por sala con icono y texto (Spec 03). |
| Abandonar el evento | Asistente, Expositor | Botón «Abandonar evento» de la cabecera | Requiere red. Libera la pulsera y vuelve a «Unirse» (Spec 09b, 15). |
| Configurar el reto de su stand | Expositor | «Mi stand» (`MiStandScreen`) | Un quiz, un minijuego o los dos (Spec 13, 17). |
