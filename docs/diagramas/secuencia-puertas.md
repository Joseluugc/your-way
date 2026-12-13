# Secuencia: control de puertas con la pulsera, sin conexión

Diagrama de secuencia del control de accesos en una puerta con la pulsera vinculada (TASK-70; Spec 05, US-5.2; Spec 15, US-15.6). Va en el **Anexo II** de la memoria. La imagen exportada es [`secuencia-puertas.png`](secuencia-puertas.png).

```mermaid
sequenceDiagram
    autonumber
    actor S as Staff
    participant P as DoorAccessScreen<br/>(useDoorAccess)
    participant N as NfcReader
    participant D as readWristband<br/>validateZoneAccess<br/>(dominio)
    participant L as SQLite local
    participant SB as Supabase

    S->>P: Elige la sala y pulsa «Entrada»
    P->>D: processDoorScan(deps, eventoId, sala, 'ENTRY')
    D->>N: readTag()
    S->>N: Acerca la pulsera al móvil
    N-->>D: UID de hardware y registro NDEF<br/>yourway:p1:#lt;user_id#gt;:#lt;evento_id#gt;

    rect rgba(238, 244, 255, 0.6)
        Note over D,L: readWristband: solo la base local, sin red.<br/>Se detiene en la primera comprobación que falla
        D->>L: buscarEtiquetaActiva(eventoId, uid)<br/>SELECT nfc_tags
        L-->>D: pulsera activa del evento con ese UID (user_id) o null
        D->>D: p1.eventoId es el evento de las puertas<br/>y el UID es la pulsera activa de p1.userId
        D->>L: findUserById(userId)<br/>SELECT users
        L-->>D: nombre, rol en el evento y evento_id
        D->>D: users.evento_id es el evento (miembro activo)
        D->>D: validateZoneAccess(rol, sala.required_role)
    end

    alt Pulsera de otro evento, de quien ya no es miembro o sin permiso
        D-->>P: OTHER_EVENT, NOT_A_MEMBER o ENTRY_DENIED
        P-->>S: Pantalla roja ✕ y vibración de error<br/>No se guarda ningún access_logs
    else Acceso permitido
        D->>L: registerEntry(userId, salaId)<br/>SELECT access_logs previos (ya dentro → ALREADY_INSIDE)
        D->>L: INSERT access_logs (ENTRY, sync_status = 'pending')
        Note over D: Publica ZoneEntryRegistered<br/>(logros de la sala)
        D-->>P: ENTRY_GRANTED
        P-->>S: Pantalla verde ✓, vibración y aviso al lector de pantalla

        alt Sin conexión
            Note over P,L: El ENTRY queda pending. Sube al volver la red,<br/>con Puertas abierta o desde SyncProvider
        else Con conexión
            P->>L: syncAccesos: pendientes(eventoId)
            L-->>P: registros pending de las salas del evento
            P->>SB: upsert access_logs (onConflict id, ignoreDuplicates)
            Note over SB: RLS (0022): solo el STAFF o el ADMIN organizador<br/>registra a un miembro activo del evento
            SB-->>P: confirmado (42501 o 23514: se descarta)
            P->>L: marcarSincronizado (sync_status = 'synced')
            P->>SB: rpc accesos_de_evento (cursor access_logs:#lt;evento_id#gt;)
            SB-->>P: entradas y salidas de las demás puertas
            P->>L: aplicarAccesosRemotos y cursor, en una transacción
        end
    end
```

**Pie de figura:** *Figura X. Diagrama de secuencia del control de puertas con la pulsera: la identidad y el rol se comprueban en SQLite, sin red, y la entrada se guarda pendiente para subirla después a Supabase.*

## Cómo leerlo

Cada columna es un participante y el tiempo avanza hacia abajo. Las flechas continuas son llamadas y las discontinuas, respuestas. El recuadro azul es la lectura de la pulsera contra la base local, sin red. El primer bloque `alt` separa el rechazo del acceso permitido, y el segundo, los dos casos de la subida: sin conexión y con conexión.

## Pasos

| Pasos | Qué ocurre | Dónde |
|---|---|---|
| 1–2 | El staff elige la sala en el selector y pulsa «Entrada». La pantalla llama al caso de uso con el evento de las puertas (el primero del perfil). | `DoorAccessScreen`, `useDoorAccess` |
| 3–5 | El lector abre una sesión NFC y devuelve el **UID de hardware** y el registro NDEF `p1` de la pulsera. La identidad física es el UID: si el uid sale de un texto NDEF, se rechaza con `READ_FAILED` (`UNREADABLE`). | `NfcReader` (`NfcManagerReader.readTag`), `pulseraNdef.ts` |
| 6–8 | Se busca el UID entre las etiquetas activas del evento en el `nfc_tags` local. Si es un estand o una sala, se responde `NOT_A_WRISTBAND`. Si el registro `p1` es de otro evento, `OTHER_EVENT`. Si el UID no es la pulsera activa de la persona del registro (regrabada, sustituida o liberada), `UNKNOWN_WRISTBAND`. Sin registro `p1` (pulseras demo del seed), la persona sale del `nfc_tags` local, y si tampoco está ahí, `UNLINKED_WRISTBAND`. | `readWristband`, `PulseraRepository.buscarEtiquetaActiva` |
| 9–11 | El nombre y el **rol en el evento** salen siempre del `users` local, nunca de la pulsera. Si su `evento_id` ya no es el evento (antiguo miembro, que la RPC `miembros_de_eventos_gestionados` deja con `evento_id = NULL`), `NOT_A_MEMBER`. | `readWristband`, `DoorUserRepository.findUserById` |
| 12 | `validateZoneAccess` compara el nivel del rol con el `required_role` de la sala (sin rol requerido basta con `ATTENDEE`). | `domain/b2b/accessValidator.ts` |
| 13–14 | **Rechazo**: pulsera de otro evento, de quien ya no es miembro o sin permiso para la sala. `describeDoorResult` da la pantalla roja a pantalla completa, con su icono, la vibración de error y el aviso al lector de pantalla. No se guarda nada. Los demás casos (no es una pulsera, sin vincular, no reconocida, error de lectura) salen en naranja. | `describeDoorResult`, `DoorAccessScreen` |
| 15–16 | **Acceso permitido**: si la persona ya consta dentro de la sala se responde `ALREADY_INSIDE` sin registrar otra entrada. Si no, se guarda el `ENTRY` en `access_logs` con `sync_status = 'pending'`, sin esperar a la red. Se publica `ZoneEntryRegistered` y la gamificación da en este móvil los logros de la sala. | `AccessLogRepository.registerEntry`, bus de eventos |
| 17–18 | La pantalla se pone verde con ✓, vibra y se anuncia al lector de pantalla. | `describeDoorResult`, `useNfcFeedback` |
| — | Sin conexión, el `ENTRY` sigue pendiente. Se sube cuando vuelve la red, con Puertas abierta (`useDoorAccess` lanza la sincronización al recuperar la conexión) o desde `SyncProvider`, después del mapa, porque la sala tiene que existir en remoto. | `syncAccesosPendientes` |
| 19–23 | Con conexión, tras cada entrada o salida, se suben los pendientes de las salas del evento con `INSERT … ON CONFLICT (id) DO NOTHING`, sin `updated_at`. La RLS de la `0022` solo deja registrar al `STAFF` o al `ADMIN` organizador, y solo a un miembro activo. Un `42501` o `23514` borra el registro en local. Un `23503` o un fallo de red lo deja `pending`. | `syncAccesos`, `supabaseAccesosRemote.insertar` |
| 24–26 | Después se bajan con la RPC `accesos_de_evento` los registros de todas las puertas, con la persona, por páginas y con el cursor `access_logs:<evento_id>`. Así este móvil sabe quién está dentro aunque entrara por otra puerta. | `syncAccesos`, `AccessLogRepository.aplicarAccesosRemotos` |

## Participantes

| Participante | Archivo |
|---|---|
| Staff | `STAFF` del evento o `ADMIN` organizador (pestaña Puertas) |
| `DoorAccessScreen` | `src/screens/DoorAccessScreen.tsx` (con `src/hooks/useDoorAccess.ts`) |
| `NfcReader` | `src/domain/nfc/nfcReader.ts` (puerto), `src/nfc/NfcManagerReader.ts` (adaptador real) |
| `readWristband` y `validateZoneAccess` | `src/domain/b2b/doorAccess.ts` (`processDoorScan`, `readWristband`, `describeDoorResult`) y `src/domain/b2b/accessValidator.ts` |
| SQLite local | Tablas `nfc_tags`, `users` y `access_logs` (`PulseraRepository`, `DoorUserRepository`, `AccessLogRepository`) |
| Supabase | `src/sync/accesosSync.ts` y `src/sync/supabaseAccesosRemote.ts`, con `src/domain/b2b/syncAccesos.ts` |
