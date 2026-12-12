# Estados del intento de un reto

Diagrama de estados de un intento del reto de un stand (TASK-74, Spec 13, cambiada por la Spec 17). Va en el **Anexo II** de la memoria. La imagen exportada es [`estados-intento-reto.png`](estados-intento-reto.png).

```mermaid
stateDiagram-v2
    direction LR

    state escaneo <<choice>>
    [*] --> escaneo : el asistente escanea el stand

    state "Ya sellado (ALREADY_STAMPED)" as YaSellado
    state "Sello directo (sin reto)" as SinReto
    state "Disponible (quedan intentos del tipo)" as Disponible
    state "En curso (resultado = ABANDONADO, en_curso = 1)" as EnCurso
    state "SUPERADO" as Superado
    state "FALLADO" as Fallado
    state "ABANDONADO" as Abandonado
    state "Agotado (CHALLENGE_EXHAUSTED)" as Agotado
    state quedan <<choice>>

    escaneo --> YaSellado : 1. ya tiene el sello
    escaneo --> SinReto : 2. no queda reto del tipo elegido<br/>(nunca lo hubo o se quitó, aunque estuviera agotado)
    escaneo --> Disponible : 3. quedan intentos del tipo<br/>(CHALLENGE_REQUIRED)
    escaneo --> Agotado : 4. sin intentos del tipo<br/>(CHALLENGE_EXHAUSTED)

    Disponible --> EnCurso : empieza el reto<br/>(quiz: primera pregunta, juego: onListo)
    EnCurso --> Superado : lo supera<br/>(completarReto: intento y sello en una transacción)
    EnCurso --> Fallado : no lo supera<br/>(cerrarIntento)
    EnCurso --> Abandonado : sale o desmonta la pantalla<br/>(cerrarIntento)
    EnCurso --> Abandonado : app cerrada con el intento a medias<br/>(se cierra al volver a abrirla: cerrarIntentosEnCurso)

    Fallado --> quedan
    Abandonado --> quedan
    quedan --> Disponible : intentos del tipo < MAX_INTENTOS_POR_TIPO
    quedan --> Agotado : intentos del tipo = MAX_INTENTOS_POR_TIPO

    Superado --> [*] : sello conseguido
    SinReto --> [*] : sello conseguido
    YaSellado --> [*] : no se escribe nada
    Agotado --> [*] : sin sello (definitivo)

    note right of Disponible
        MAX_INTENTOS_POR_TIPO: quiz 1, juego 3.
        El tipo del primer intento bloquea el otro.
        Editar el reto no reinicia los intentos.
    end note
```

**Pie de figura:** *Figura X. Diagrama de estados del intento de un reto: el intento se guarda como abandonado al empezar y se cierra como superado, fallado o abandonado, con un límite de intentos por tipo de reto.*

## Cómo leerlo

Cada caja es un estado y cada flecha, una transición con su causa. El primer rombo es lo que decide el escáner al leer el stand: se comprueba en el orden numerado (1 a 4) y gana la primera condición que se cumple. El segundo rombo decide, tras un intento no superado, si quedan intentos del mismo tipo. La nota resume las reglas del límite.

## Estados

| Estado | Significado | Dónde se guarda |
|---|---|---|
| Ya sellado | Ya tenía el sello del stand: `previewStamp` devuelve `ALREADY_STAMPED` y no se abre el reto. Tiene prioridad sobre todo lo demás. | No se escribe nada |
| Sello directo | No queda reto que jugar del tipo elegido (`SIN_RETO`): el stand no tiene reto, o se quitó el del tipo bloqueado. Se sella con `stampStand`. | `user_stamps` (`StampRepository.stampStand`) |
| Disponible | El stand tiene un reto sin superar y quedan intentos de ese tipo. El escáner devuelve `CHALLENGE_REQUIRED`. | Se calcula con `estadoRetosDelAsistente` |
| En curso | El intento se guarda **al empezar** con `resultado = 'ABANDONADO'` y `en_curso = 1`. Así, salir o cerrar la app gasta el intento. | `reto_intentos` (`RetoRepository.iniciarIntento`) |
| `SUPERADO` | Lo ha superado. El intento se cierra y el sello se crea en la misma transacción. Sin XP (Spec 17). | `reto_intentos` y `user_stamps` (`StampRepository.completarReto`) |
| `FALLADO` | Ha terminado sin llegar al mínimo de aciertos o de puntuación. | `reto_intentos` (`RetoRepository.cerrarIntento`) |
| `ABANDONADO` | Ha salido a mitad o la app se cerró con el intento en curso. | `reto_intentos` (`cerrarIntento` o `cerrarIntentosEnCurso`) |
| Agotado | Ha gastado los intentos del tipo elegido. El escáner devuelve `CHALLENGE_EXHAUSTED` y no hay sello. | Se calcula con `estadoRetosDelAsistente` |

Al cerrarse, el intento queda con `en_curso = 0` y `synced = 0`. `syncGamification` lo sube después (`ON CONFLICT (id) DO NOTHING`). Los intentos en curso no se suben.

## Transiciones

| Transición | Causa | Dónde |
|---|---|---|
| Escaneo → Ya sellado / Sello directo / Disponible / Agotado | `processStampScan` comprueba primero `previewStamp` (ya sellado o stand no disponible) y después `estadoRetosDelAsistente`: superado, sin reto del tipo, quedan intentos o agotado, en ese orden. | `domain/nfc/stampScan.ts`, `domain/retos/intentos.ts` |
| Disponible → En curso | Empieza el reto: en el quiz, al mostrar la primera pregunta; en el juego, cuando `onListo` avisa de que la partida empezó. Un error antes no gasta intento. | `useRetoStand` |
| En curso → `SUPERADO` | El móvil corrige sin red y lo da por superado. Si el intento ya no estaba en curso, no se sella nada. | `completarReto`, `partidaCuestionario.ts`, `correccion.ts` |
| En curso → `FALLADO` | No llega al mínimo. | `useRetoStand.terminar` |
| En curso → `ABANDONADO` | Sale de la pantalla o la desmonta (atrás, cambio de pestaña). Si la app se cerró, la fila ya tiene `resultado = 'ABANDONADO'` desde que empezó, pero sigue con `en_curso = 1` hasta que la app vuelve a abrirse y `GamificationProvider` la cierra (`en_curso = 0`). Hasta entonces no se sube. | `useRetoStand.abandonar`, `RetoRepository.cerrarIntentosEnCurso` |
| `FALLADO` / `ABANDONADO` → Disponible | Quedan intentos del mismo tipo: puede volver a jugar desde «Jugar otra vez» o escaneando el stand. | `intentosRestantesDeTipo` |
| `FALLADO` / `ABANDONADO` → Agotado | Ha gastado el máximo del tipo: 1 en el quiz y 3 en el juego. | `MAX_INTENTOS_POR_TIPO` (`domain/retos/reto.ts`) |

## Reglas del límite

- Los intentos se cuentan por persona, stand y tipo de reto (`MAX_INTENTOS_POR_TIPO`: `CUESTIONARIO` 1, `MINIJUEGO` 3).
- Un stand tiene como mucho un reto de cada tipo. El tipo del primer intento bloquea el otro.
- Editar el reto no reinicia los intentos.
- Si se quita el reto del tipo elegido, el stand se sella sin reto al escanearlo. Esto gana sobre «agotado»: `estadoRetosDelAsistente` solo considera los retos del tipo bloqueado y, si no queda ninguno, devuelve `SIN_RETO` antes de contar intentos. Ocurre aunque el stand tenga todavía un reto del otro tipo.
- Los intentos se cuentan con el `reto_intentos` local, que se sube y no se baja: reinstalar la app o cambiar de móvil los reinicia. Es una limitación aceptada en la Spec 13.
