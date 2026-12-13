# Casos de uso: miembros del evento

Diagrama de casos de uso del **Usuario sin evento**, del **Asistente** (`ATTENDEE`), del **VIP** (`VIP`) y del **Expositor** (`EXHIBITOR`) (TASK-76). Va en el **Anexo I** de la memoria, debajo del de gestión del evento.

Está dibujado en UML con Visual Paradigm Online y exportado a [`casos-uso-asistente.png`](casos-uso-asistente.png) (escala 200 %, borde 80 para que la marca de agua del plan gratuito no tape nada). No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.

![Casos de uso de los miembros del evento](casos-uso-asistente.png)

**Pie de figura:** *Figura X. Casos de uso de los miembros del evento: el Usuario sin evento, el Asistente (`ATTENDEE`), el VIP (`VIP`) y el Expositor (`EXHIBITOR`).*

## Cómo leerlo

- El recuadro es el **límite del sistema**: «Your Way: el evento desde el móvil del miembro».
- Las **líneas continuas** son asociaciones: el actor inicia el caso de uso.
- Las **flechas con triángulo hueco** son generalizaciones: Asistente, VIP y Expositor heredan de **Miembro del evento**, un actor abstracto (en cursiva y con `{abstract}`). Todo lo que hace el Miembro del evento lo pueden hacer los tres.
- Las **flechas discontinuas** son dependencias entre casos de uso:
  - `«include»` va del caso base al incluido, que siempre se ejecuta.
  - `«extend»` va de la extensión al caso base, que se amplía solo si se cumple la condición entre corchetes.

## Actores

| Actor | Quién es en la app |
|---|---|
| **Usuario sin evento** «VISITANTE» | Persona que aún no pertenece a ningún evento. Si no tiene cuenta, no tiene rol (no hay fila en `users` ni sesiones anónimas): solo puede registrarse o iniciar sesión. Al registrarse, el trigger `handle_new_user` le da el rol global `USER` y solo ve la pantalla «Unirse a un evento». |
| ***Miembro del evento*** `{abstract}` | Actor abstracto: cualquier `USER` con una fila activa en `evento_miembros`. Agrupa lo que comparten Asistente, VIP y Expositor. No es un rol de la app. |
| **Asistente** «ATTENDEE» | Miembro con `evento_miembros.rol = ATTENDEE`. Pestañas: Pasaporte, Escáner, Mapa, Contactos y Perfil. |
| **VIP** «VIP» | Miembro con rol `VIP`. Las mismas pestañas que un asistente; además entra en las salas VIP. |
| **Expositor** «EXHIBITOR» | Miembro con rol `EXHIBITOR`. Las mismas pestañas que un asistente más «Mi stand». |

Un usuario pasa a ser miembro al unirse con el código o el QR de asistentes, como `ATTENDEE`; el rol `VIP` o `EXHIBITOR` lo asigna después el organizador.

## Casos de uso

| Caso de uso | Actor | Dónde está en la app | Notas |
|---|---|---|---|
| Registrarse | Usuario sin evento | `LoginScreen` | Nombre, apellidos, correo, teléfono y contraseña (Spec 08). |
| Iniciar sesión | Usuario sin evento | `LoginScreen` | Correo y contraseña (Spec 08). La sesión se mantiene sin conexión. |
| Unirse a un evento (código o QR) | Usuario sin evento | `UnirseEventoScreen`, `EscanearQrEventoScreen` | **Incluye** «Iniciar sesión»: hace falta una cuenta con sesión. Requiere red (Spec 09b). |
| Sellar un stand | Miembro del evento | Escáner (`ScannerScreen`) | **Incluye** «Leer etiqueta NFC»: la pegatina del stand (Spec 16). Funciona sin red. |
| Superar el reto del stand (quiz o minijuego) | Miembro del evento | `RetoStandScreen` | **Extiende** «Sellar un stand» si el stand tiene reto. Quiz (1 intento) o minijuego (3 intentos); si el stand tiene los dos, el asistente elige uno (Spec 17). |
| Valorar un stand sellado | Miembro del evento | `ValorarStandModal` | **Extiende** «Sellar un stand» tras el sello; también desde las tarjetas selladas del pasaporte. De 1 a 5 estrellas, una vez por stand. Secuencia en el Anexo II. |
| Escanear la pegatina de una sala | Miembro del evento | Escáner | **Incluye** «Leer etiqueta NFC». Da los logros de la sala, sin sello; las salas VIP no tienen logros (Spec 17). |
| Intercambiar contactos | Miembro del evento | Contactos (`ContactosScreen`) | **Incluye** «Leer etiqueta NFC»: la pulsera del otro miembro. Correo y teléfono solo si él comparte su contacto (Spec 15). |
| Leer etiqueta NFC | — (incluido) | `NfcReader` (`src/nfc/`) | Lee el UID de hardware y, en las pulseras, el registro NDEF `yourway:p1`. |
| Vincular su pulsera | Miembro del evento | «Mi pulsera» (`MiPulseraScreen`) | **Incluye** «Grabar etiqueta NFC». Sin red (Spec 15). También permite revincularla. |
| Grabar etiqueta NFC | — (incluido) | `NfcReader.writeWristband` (`domain/nfc/escrituraPulsera.ts`) | En una sola sesión: lee el UID, comprueba el `nfc_tags` local, graba el registro `yourway:p1:<user_id>:<evento_id>` (sin datos personales) y lo relee para confirmarlo. |
| Consultar pasaporte y logros | Miembro del evento | Pasaporte (`PassportScreen`) | Sellos, logros (también los bloqueados) e insignia «Crítico de stands» (Spec 14b, 17). |
| Consultar el ranking de stands | Miembro del evento | Pasaporte, «Stands mejor valorados» | Media bayesiana; cuenta al momento la valoración propia aún sin subir (Spec 14b). |
| Valorar el evento | Miembro del evento | Pasaporte, `ValorarEventoModal` | Estrellas y comentario de hasta 500 caracteres, una vez por evento. Tras la finalización se avisa en «Unirse» (Spec 14b). |
| Consultar mapa y aforo | Miembro del evento | Mapa (`MapScreen`) | Semáforo de aforo por sala con icono y texto (Spec 03). |
| Abandonar el evento | Miembro del evento | Botón «Abandonar evento» de la cabecera | Requiere red. Libera la pulsera y vuelve a «Unirse» (Spec 09b, 15). |
| Configurar el reto de su stand | Expositor | «Mi stand» (`MiStandScreen`) | Un quiz, un minijuego o los dos (Spec 13, 17). |
