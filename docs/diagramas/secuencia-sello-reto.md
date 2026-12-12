# Secuencia: sellar un stand con reto

Diagrama de secuencia de cómo se consigue el sello de un stand que tiene reto (TASK-74, Spec 13, cambiada por la Spec 17). Va en el **Anexo II** de la memoria. La imagen exportada es [`secuencia-sello-reto.png`](secuencia-sello-reto.png).

```mermaid
sequenceDiagram
    autonumber
    actor A as Asistente
    participant E as ScannerScreen<br/>(useStampScanner)
    participant N as NfcReader
    participant D as processStampScan<br/>(dominio)
    participant R as RetoStandScreen<br/>(useRetoStand)
    participant RR as RetoRepository
    participant SR as StampRepository
    participant L as SQLite local
    participant S as syncGamification
    participant SB as Supabase

    A->>E: Pulsa «Escanear» y acerca el móvil al stand
    E->>D: processStampScan(deps, userId, eventoId)
    D->>N: readTag()
    N-->>D: UID de hardware de la pegatina
    D->>L: findByUidInEvent(eventoId, uid) en nfc_tags
    L-->>D: STAND_POINT del stand
    D->>SR: previewStamp(userId, standId, eventoId)
    SR->>L: SELECT stands / user_stamps
    L-->>SR: stand activo, sin sello
    D->>RR: getRetosDeStand y getIntentosDelStand
    RR->>L: SELECT stand_retos / reto_intentos
    L-->>RR: retos e intentos previos
    D->>D: estadoRetosDelAsistente(retos, intentos)

    alt Intentos agotados del tipo elegido, con su reto aún activo
        D-->>E: CHALLENGE_EXHAUSTED (maxIntentos)
        E-->>A: «Reto agotado»: no hay sello
    else Sin reto que jugar (se quitó el del tipo elegido)
        D->>SR: stampStand: sella directamente
    else Reto pendiente
        D-->>E: CHALLENGE_REQUIRED (opciones)
        E-->>A: Solo el tipo ya empezado, o «Hacer quiz (1 intento)» / «Jugar (3 intentos)» si aún no eligió
        A->>E: Elige un reto
        E->>R: router.push(reto/[standId]?tipo=…)
        R->>SR: previewStamp y estado del reto otra vez
        R-->>A: Intro: «Intento N de M»
        A->>R: Empieza (quiz: primera pregunta, juego: onListo)
        R->>RR: iniciarIntento
        RR->>L: INSERT reto_intentos (ABANDONADO, en_curso = 1, synced = 0)
        A->>R: Responde el quiz o juega la partida
        R->>R: resultadoCuestionario / corregirMinijuego

        alt Superado
            R->>SR: completarReto(intentoId, aciertos, puntuacion)
            rect rgba(238, 244, 255, 0.6)
                Note over SR,L: Una sola transacción, sin red
                SR->>L: UPDATE reto_intentos SET resultado = SUPERADO, en_curso = 0
                SR->>L: INSERT user_stamps (trivia_result = 'SKIPPED', synced = 0)
                SR->>L: INSERT user_achievements del stand (synced = 0)
            end
            SR-->>R: NEW_STAMP (stand, logros)
            Note over R: Publica RecompensaConseguida (aviso flotante)<br/>y HapticFeedbackRequested por cada logro
            R-->>A: «¡Reto superado!» con el sello, sin XP
        else Fallado
            R->>RR: cerrarIntento(FALLADO)
            RR->>L: UPDATE reto_intentos SET resultado = FALLADO, en_curso = 0
            R-->>A: «Reto no superado» y los intentos que quedan
        end
    end

    Note over E,S: sincronizar() tras un sello nuevo. GamificationProvider también sincroniza<br/>al montar y al recuperar la red: así suben los intentos FALLADO y ABANDONADO
    alt Sin conexión
        S-->>S: Las filas quedan con synced = 0 para el siguiente intento
    else Con conexión
        S->>SB: Baja los sellos, logros y ranking del miembro
        S->>SB: upsert user_stamps (ON CONFLICT user_id, stand_id DO NOTHING)
        S->>SB: upsert reto_intentos con en_curso = 0 (ON CONFLICT id DO NOTHING)
        S->>SB: upsert user_achievements
        SB-->>S: filas confirmadas o descartadas
        S->>L: markSynced (synced = 1)
    end
```

**Pie de figura:** *Figura X. Diagrama de secuencia del sello de un stand con reto: el móvil decide si se supera el reto y guarda el sello sin red; después se sincroniza con Supabase.*

## Cómo leerlo

Cada columna es un participante y el tiempo avanza hacia abajo. Las flechas continuas son llamadas y las discontinuas, respuestas. El recuadro azul es la transacción local. Los bloques `alt` separan los casos: qué devuelve el escáner, si se supera el reto y si hay conexión al sincronizar.

## Pasos

| Pasos | Qué ocurre | Dónde |
|---|---|---|
| 1–6 | El escáner lee el UID de hardware de la pegatina y la busca solo entre las activas del evento. Un uid sacado de un texto NDEF se rechaza (Spec 16). | `useStampScanner`, `processStampScan`, `NfcTagRepository.findByUidInEvent` |
| 7–9 | `previewStamp` comprueba, sin escribir, que el stand está activo y que aún no tiene el sello. Ya sellado o no disponible tienen prioridad sobre el reto. | `StampRepository`, `domain/gamification/stamp.ts` |
| 10–13 | Se leen los retos del stand (uno por tipo como mucho) y los intentos del asistente, y `estadoRetosDelAsistente` decide. | `RetoRepository`, `domain/retos/intentos.ts` |
| 14–15 | Si gastó los intentos del tipo elegido, devuelve `CHALLENGE_EXHAUSTED` y no hay sello. | `processStampScan` |
| 16 | Si se quitó el reto del tipo elegido, se sella directamente con `stampStand`. | `processStampScan`, `StampRepository` |
| 17–20 | Con reto pendiente devuelve `CHALLENGE_REQUIRED`. Con un reto, el botón es «Empezar reto». Con quiz y juego, «Hacer quiz (1 intento)» o «Jugar (3 intentos)», pero solo si aún no ha empezado ninguno: tras el primer intento, `estadoRetosDelAsistente` solo ofrece el tipo ya elegido (`tipoBloqueado`). La pantalla abre la ruta del reto con el tipo elegido. | `ScannerScreen`, `retoPendiente.opciones` |
| 21–22 | `useRetoStand` vuelve a comprobar el sello y el reto: abrir la ruta con un tipo bloqueado no permite jugarlo. | `useRetoStand` |
| 23–25 | **El intento se guarda al empezar** como `ABANDONADO` y `en_curso = 1`: en el quiz al mostrar la primera pregunta y en el juego con `onListo`. Salir o cerrar la app lo gasta. | `RetoRepository.iniciarIntento` |
| 26–27 | El móvil corrige el quiz o compara la puntuación del juego con la mínima, sin red. | `partidaCuestionario.ts`, `correccion.ts` |
| 28–33 | Si se supera, `completarReto` cierra el intento como `SUPERADO` y crea el sello y los logros del stand en una sola transacción. Si el intento ya no estaba en curso, no se sella nada. Superar el reto no da XP (Spec 17). Se publica `RecompensaConseguida` y el aviso flotante lo muestra. | `StampRepository.completarReto`, `domain/gamification/completarReto.ts`, `recompensas.ts` |
| 34–36 | Si falla, el intento se cierra con `resultado = 'FALLADO'` y `en_curso = 0`, y la pantalla muestra los intentos que quedan del mismo tipo. | `RetoRepository.cerrarIntento`, `intentosRestantesDeTipo` |
| 37 | `sincronizar()` se llama tras un sello nuevo. Además, `GamificationProvider` sincroniza al montar y al recuperar la red, así que los intentos `FALLADO` y `ABANDONADO`, que no dan sello, también suben. Sin conexión, todo queda pendiente (`synced = 0`) para la siguiente sincronización. | `syncGamification`, `GamificationProvider` |
| 38–43 | Con conexión, `syncGamification` baja primero los sellos, logros y ranking del miembro. Después sube los sellos, porque `consultar_premio` y `entregar_premio` los cuentan en el servidor. Luego sube los intentos cerrados (`en_curso = 0`) y los logros. `evento_id` lo fija un trigger del servidor. | `syncGamification`, `supabaseGamificationRemote` |

## Participantes

| Participante | Archivo |
|---|---|
| `ScannerScreen` | `src/screens/ScannerScreen.tsx` (con `src/hooks/useStampScanner.ts`) |
| `NfcReader` | `src/domain/nfc/nfcReader.ts` (adaptadores en `src/nfc/`) |
| `processStampScan` | `src/domain/nfc/stampScan.ts` |
| `RetoStandScreen` | `src/screens/RetoStandScreen.tsx` (con `src/hooks/useRetoStand.ts`) |
| `RetoRepository` | `src/database/RetoRepository.ts` |
| `StampRepository` | `src/database/StampRepository.ts` (usa `completarReto` y `sellarDentroDeTransaccion`) |
| SQLite local | Tablas `nfc_tags`, `stand_retos`, `reto_intentos`, `user_stamps` y `user_achievements` |
| `syncGamification` | `src/domain/gamification/syncGamification.ts`, lanzado por `GamificationProvider` |
| Supabase | `src/sync/supabaseGamificationRemote.ts` (`uploadUserStamps`, `uploadRetoIntentos`, `uploadUserAchievements`) |

## Limitaciones aceptadas

Son decisiones de la Spec 13 (apartado de decisiones y riesgos), no fallos del diagrama:

- **El móvil decide si se supera el reto.** Es la única forma de jugar sin red. Una RPC de validación en el servidor rompería el modo offline. La RLS de `user_stamps` (0017) solo exige que el sello sea propio y de un miembro del evento: no comprueba que exista un intento `SUPERADO`. Quien llame a Supabase directamente puede sellar sin jugar, y esos sellos cuentan para `consultar_premio` y `entregar_premio`.
- **Los intentos se suben, pero no se bajan.** El límite por tipo se cuenta con el `reto_intentos` local. Reinstalar la app, borrar sus datos o cambiar de móvil reinicia los intentos. También se pierde un intento con `en_curso = 1` si se desinstala la app antes de volver a abrirla. Los intentos cerrados quedan en el servidor por si una spec futura los baja.
- **`trivia_result = 'SKIPPED'` en todos los sellos.** La Micro-Trivia ya no existe y el campo se mantiene por compatibilidad (0017). Un sello con reto no se distingue por ese campo: se distingue por su intento `SUPERADO` en `reto_intentos`.
