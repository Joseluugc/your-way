# Casos de uso: gestión del evento

Diagrama de casos de uso del **Organizador** (`ADMIN`) y del **Staff** (`STAFF`) de un evento (TASK-72). Va en el **Anexo I** de la memoria.

Está dibujado en UML con Visual Paradigm Online y exportado a [`casos-uso-gestion.png`](casos-uso-gestion.png) (escala 200 %, borde 80 para que la marca de agua del plan gratuito no tape nada). No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.

![Casos de uso de la gestión del evento](casos-uso-gestion.png)

**Pie de figura:** *Figura X. Casos de uso de la gestión del evento: el Organizador (`ADMIN`) y el Staff (`STAFF`).*

## Cómo leerlo

- El recuadro es el **límite del sistema**: «Your Way: gestión del evento».
- Las **líneas continuas** son asociaciones: el actor inicia el caso de uso.
- Las **flechas con triángulo hueco** son generalizaciones: Organizador y Staff heredan de **Gestor del evento**, un actor abstracto (en cursiva y con `{abstract}`). Todo lo que hace el Gestor del evento lo pueden hacer los dos; además, el Organizador tiene sus propios casos de uso.
- Las **flechas discontinuas** son dependencias entre casos de uso:
  - `«include»` va del caso base al incluido, que siempre se ejecuta.
  - `«extend»` va de la extensión al caso base, que se amplía solo si el actor lo elige o se cumple la condición entre corchetes.
- Las extensiones (columna derecha) no tienen asociación propia con un actor: se hacen siempre desde el caso que extienden.

### Casos de uso agrupados

Hemos decidido juntar en una sola burbuja varias operaciones sobre el mismo elemento, como **«Crear y editar stands»**, **«Crear y editar salas»** y **«Borrar stands y salas»**, para que el diagrama tenga mejor orden y no se llene de burbujas casi iguales. **No es lo correcto en UML**: cada caso de uso debería ser un único objetivo del actor (por ejemplo, «Crear stand» y «Editar stand» por separado), y las relaciones `«extend»` deberían apuntar al caso concreto que amplían. Se ha aceptado esa simplificación a sabiendas.

## Actores

| Actor | Quién es en la app |
|---|---|
| **Organizador** «ADMIN» | Cuenta con rol global `ADMIN` que crea el evento (`eventos.organizador_id`). No es miembro de su evento: no tiene pulsera ni pasaporte. Solo tiene un evento activo a la vez (`eventos_un_activo_por_admin`). |
| ***Gestor del evento*** `{abstract}` | Actor abstracto: quien puede gestionar el evento según `puede_gestionar_evento` (o `controla_puertas` en las puertas): el `STAFF` del evento o el `ADMIN` organizador, con el evento **sin finalizar**. No es un rol de la app. |
| **Staff** «STAFF» | Miembro del evento con `evento_miembros.rol = 'STAFF'`. Entra con el código de staff (`codigo_staff`), que ya funciona con el evento en preparación. |

## Casos de uso

| Caso de uso | Actor | Dónde está en la app | Notas |
|---|---|---|---|
| Crear evento (aforo global y plano) | Organizador | `CreateEventScreen` | Aforo global obligatorio (1–2 147 483 647) y plano opcional (JPEG/PNG/WebP, ≤ 5 MiB). Se puede crear sin red. **Incluye** «Generar códigos y QR». |
| Generar códigos y QR | — (incluido) | `CreateEventScreen` | `codigo` para asistentes y `codigo_staff` para el staff, generados en el móvil con `expo-crypto`. |
| Editar evento | Organizador | `EditEventScreen`, desde Resumen | Hoy permite cambiar el aforo global y el plano. `puedeEditarConfiguracionEvento`: solo el organizador y con el evento sin finalizar. |
| Asignar roles a los miembros | Organizador | Pestaña «Miembros» (`MiembrosScreen`) | `STAFF`, `ATTENDEE`, `VIP` o `EXHIBITOR`. Requiere red. |
| Abrir evento | Organizador | Resumen, botón «Abrir evento» | RPC `abrir_evento`. Requiere red. No tiene vuelta atrás. |
| Finalizar evento | Organizador | Resumen, botón «Finalizar evento» | RPC `finalizar_evento`. Requiere red. Saca a todos los miembros, libera sus pulseras y los códigos dejan de servir. |
| Ver la valoración del evento | Organizador | Resumen | Media de las `event_ratings` del evento (Spec 14a). |
| Controlar puertas | Gestor del evento | Pestaña «Puertas» (`DoorAccessScreen`) | **Incluye** «Leer pulsera NFC». Registra entradas y salidas por sala. |
| Entregar premio de salida | Gestor del evento | Ruta `salida` (`SalidaPremioScreen`), desde Puertas | **Incluye** «Leer pulsera NFC». RPC `consultar_premio` y `entregar_premio`. Requiere red. Una sola entrega por persona y evento. |
| Leer pulsera NFC | — (incluido) | `readWristband` (`domain/b2b/doorAccess.ts`) | Identifica al miembro por el UID de su pulsera activa y el registro `yourway:p1`. |
| Configurar premios de salida | Gestor del evento | Resumen, «Premios de salida» (`EditorTramosModal`) | Tramos de porcentaje y premio (TASK-44). |
| Asignar expositor al stand | Gestor del evento | `SelectorExpositor` | Un miembro `EXHIBITOR` pasa a ser `stands.owner_id`. Requiere red. |
| Crear y editar stands | Gestor del evento | Mapa | La sala del stand se calcula con punto en polígono (`asignarSalaDeStand`). |
| Crear y editar salas | Gestor del evento | Mapa | Polígono de 3 a 20 vértices, sin solapes (Spec 12). |
| Asignar pegatina NFC al stand | Gestor del evento | Ficha del stand (`EtiquetaNfcEstand`) | **Extiende** «Crear y editar stands». Funciona sin red (Spec 16). |
| Configurar reto del stand | Gestor del evento | `EditorRetoModal` | **Extiende** «Crear y editar stands». Quiz, minijuego o los dos (Spec 13, 17). El `EXHIBITOR` dueño también puede editarlo; está en el diagrama de los miembros. |
| Borrar stands y salas | Gestor del evento | Ficha del mapa | **Extiende** «Crear y editar stands» solo con el evento **en preparación** (RPC `borrar_stand`/`borrar_sala`, con red). El Staff solo puede borrar lo que creó; el Organizador, cualquiera. |
| Configurar logros | Gestor del evento | `EditorLogros`, dentro de los formularios de stand y sala | **Extiende** «Crear y editar stands» y «Crear y editar salas». No dan XP (TASK-41). |
