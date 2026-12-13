# Secuencia: control de puertas con la pulsera, sin conexión

Diagrama de secuencia del control de accesos en una puerta con la pulsera vinculada (TASK-70; Spec 05, US-5.2; Spec 15, US-15.6). Va en el **Anexo II** de la memoria.

Está dibujado en UML con Visual Paradigm Online y exportado a [`secuencia-puertas.png`](secuencia-puertas.png) (escala 200 %, borde 160 para que la marca de agua del plan gratuito no tape nada). No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.

![Secuencia del control de puertas con la pulsera](secuencia-puertas.png)

**Pie de figura:** *Figura X. Diagrama de secuencia del control de puertas con la pulsera: la identidad y el rol se comprueban en SQLite, sin red, y la entrada se guarda pendiente para subirla después a Supabase.*

## Cómo leerlo

- Cada **línea de vida** es un participante, con la notación `:Tipo`, y el tiempo avanza hacia abajo. Los rectángulos estrechos son **barras de activación**: el participante está ejecutando.
- Tipos de mensaje:
  - Línea continua con **punta llena**: llamada síncrona.
  - Línea continua con **punta abierta**: mensaje asíncrono (acciones de la persona y `publish` al bus de eventos).
  - Línea **discontinua**: respuesta.
- Los mensajes van numerados para enlazarlos con la tabla de pasos.
- Los **autoenvíos** (8, 11 y 12) son comprobaciones de `:doorAccess` sobre sus propios datos.
- El fragmento **`alt`** separa el rechazo del acceso permitido. El **`opt [hay conexión]`** contiene la subida y la bajada, que solo ocurren con red.
- Las **notas** aclaran lo que no es un mensaje.

## Cambios respecto a la versión en Mermaid

- **Líneas de vida.** Ahora son objetos (`:doorAccess`, el módulo `domain/b2b/doorAccess.ts`), no una lista de funciones («readWristband / validateZoneAccess»). Llevan barras de activación.
- **`ZoneEntryRegistered`.** Pasa de nota a mensaje asíncrono `publish(ZoneEntryRegistered)` hacia una línea de vida `:EventBus` (`domain/events/eventBus.ts`): es una interacción real con otro participante.
- **«Sin conexión».** Era un operando de `alt` que solo tenía una nota. Ahora es un `opt [hay conexión]`, y lo que pasa sin red queda en una nota debajo.
- **`registerEntry`.** El SELECT y el INSERT eran dos mensajes, pero son una sola llamada a `AccessLogRepository.registerEntry`. Ahora es un mensaje con su respuesta (`timestamp`); si la persona ya está dentro, la llamada falla y `processDoorScan` devuelve `ALREADY_INSIDE`.
- **Mensajes de la persona.** «Elegir la sala» y «acercar la pulsera» son asíncronos: la persona no espera una respuesta de la app.

## Pasos

| Pasos | Qué ocurre | Dónde |
|---|---|---|
| 1–2 | El staff elige la sala en el selector y pulsa «Entrada». La pantalla llama al caso de uso con el evento de las puertas (el primero del perfil). | `DoorAccessScreen`, `useDoorAccess` |
| 3–5 | El lector abre una sesión NFC y devuelve el **UID de hardware** y el registro NDEF `p1` de la pulsera. La identidad física es el UID: si el uid sale de un texto NDEF, se rechaza con `READ_FAILED` (`UNREADABLE`). | `NfcReader` (`NfcManagerReader.readTag`), `pulseraNdef.ts` |
| 6–8 | Se busca el UID entre las etiquetas activas del evento en el `nfc_tags` local. Si es un estand o una sala, se responde `NOT_A_WRISTBAND`. Si el registro `p1` es de otro evento, `OTHER_EVENT`. Si el UID no es la pulsera activa de la persona del registro (regrabada, sustituida o liberada), `UNKNOWN_WRISTBAND`. Sin registro `p1` (pulseras demo del seed), la persona sale del `nfc_tags` local, y si tampoco está ahí, `UNLINKED_WRISTBAND`. | `readWristband`, `PulseraRepository.buscarEtiquetaActiva` |
| 9–11 | El nombre y el **rol en el evento** salen siempre del `users` local, nunca de la pulsera. Si su `evento_id` ya no es el evento (antiguo miembro, que la RPC `miembros_de_eventos_gestionados` deja con `evento_id = NULL`), `NOT_A_MEMBER`. | `readWristband`, `DoorUserRepository.findUserById` |
| 12 | `validateZoneAccess` compara el nivel del rol con el `required_role` de la sala (sin rol requerido basta con `ATTENDEE`). | `domain/b2b/accessValidator.ts` |
| 13–14 | **Rechazo**: pulsera de otro evento, de quien ya no es miembro o sin permiso para la sala. `describeDoorResult` da la pantalla roja a pantalla completa, con su icono, la vibración de error y el aviso al lector de pantalla. No se guarda nada. Los demás casos (no es una pulsera, sin vincular, no reconocida, error de lectura) salen en naranja. | `describeDoorResult`, `DoorAccessScreen` |
| 15–16 | **Acceso permitido**: si la persona ya consta dentro de la sala, `registerEntry` falla y se responde `ALREADY_INSIDE` sin registrar otra entrada. Si no, se guarda el `ENTRY` en `access_logs` con `sync_status = 'pending'`, sin esperar a la red. | `AccessLogRepository.registerEntry` |
| 17 | Se publica `ZoneEntryRegistered` y la gamificación da en este móvil los logros de la sala. | bus de eventos, `registerGamificationModule` |
| 18–19 | La pantalla se pone verde con ✓, vibra y se anuncia al lector de pantalla. | `describeDoorResult`, `useNfcFeedback` |
| — | Sin conexión, el `ENTRY` sigue pendiente. Se sube cuando vuelve la red, con Puertas abierta (`useDoorAccess` lanza la sincronización al recuperar la conexión) o desde `SyncProvider`, después del mapa, porque la sala tiene que existir en remoto. | `syncAccesosPendientes` |
| 20–24 | Con conexión, tras cada entrada o salida, se suben los pendientes de las salas del evento con `INSERT … ON CONFLICT (id) DO NOTHING`, sin `updated_at`. La RLS de la `0022` solo deja registrar al `STAFF` o al `ADMIN` organizador, y solo a un miembro activo. Un `42501` o `23514` borra el registro en local. Un `23503` o un fallo de red lo deja `pending`. | `syncAccesos`, `supabaseAccesosRemote.insertar` |
| 25–27 | Después se bajan con la RPC `accesos_de_evento` los registros de todas las puertas, con la persona, por páginas y con el cursor `access_logs:<evento_id>`. Así este móvil sabe quién está dentro aunque entrara por otra puerta. | `syncAccesos`, `AccessLogRepository.aplicarAccesosRemotos` |

## Participantes

| Participante | Archivo |
|---|---|
| Staff | `STAFF` del evento o `ADMIN` organizador (pestaña Puertas) |
| `DoorAccessScreen` | `src/screens/DoorAccessScreen.tsx` (con `src/hooks/useDoorAccess.ts`) |
| `NfcReader` | `src/domain/nfc/nfcReader.ts` (puerto), `src/nfc/NfcManagerReader.ts` (adaptador real) |
| `:doorAccess` (`readWristband` y `validateZoneAccess`) | `src/domain/b2b/doorAccess.ts` (`processDoorScan`, `readWristband`, `describeDoorResult`) y `src/domain/b2b/accessValidator.ts` |
| `:EventBus` | `src/domain/events/eventBus.ts` (el handler de `registerGamificationModule` guarda los logros de la sala) |
| SQLite local | Tablas `nfc_tags`, `users` y `access_logs` (`PulseraRepository`, `DoorUserRepository`, `AccessLogRepository`) |
| Supabase | `src/sync/accesosSync.ts` y `src/sync/supabaseAccesosRemote.ts`, con `src/domain/b2b/syncAccesos.ts` |
