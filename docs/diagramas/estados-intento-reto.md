# Estados del reto de un stand para un asistente

Diagrama de estados del reto de un stand visto desde un asistente, con sus intentos (TASK-74, Spec 13, cambiada por la Spec 17). Va en el **Anexo II** de la memoria.

Está dibujado en UML con Visual Paradigm Online y exportado a [`estados-intento-reto.png`](estados-intento-reto.png) (escala 200 %, borde 160: con 80 la marca de agua del plan gratuito tapaba una transición). No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.

![Estados del reto de un stand para un asistente](estados-intento-reto.png)

**Pie de figura:** *Figura X. Diagrama de estados del reto de un stand para un asistente: el intento se guarda como abandonado al empezar y se cierra como superado, fallado o abandonado, con un límite de intentos por tipo de reto.*

## Cómo leerlo

- La máquina de estados es la de **un stand con reto para un asistente** (la pareja persona–stand). El círculo negro es el estado inicial: aún no lo ha escaneado.
- Las **flechas** son transiciones con la notación `evento [guarda] / efecto`. Los efectos nombran el método que escribe en SQLite o el resultado que devuelve el escáner (`CHALLENGE_REQUIRED`, `CHALLENGE_EXHAUSTED`, `ALREADY_STAMPED`).
- Los **rombos** son pseudoestados de elección: se sale por la rama cuya guarda se cumple.
  - El de la izquierda es lo que decide `processStampScan` al escanear.
  - El de abajo decide, tras un intento no superado, si quedan intentos del mismo tipo.
- El compartimento bajo el nombre de un estado guarda sus **transiciones internas** (volver a escanear sin salir del estado) y la acción `entry` de «Intento en curso».
- Las **notas** resumen las reglas del límite y cómo se guarda el intento.

## Cambios respecto a la versión en Mermaid

- **Un solo objeto.** El Mermaid mezclaba los estados de un intento (`reto_intentos`) con los resultados del escaneo. «Ya sellado» y «Sello directo» no son estados de ningún intento, porque en esos casos no se crea ninguno. Ahora el objeto es el stand para el asistente:
  - «Ya sellado» pasa a ser la transición interna `escanearStand() / ALREADY_STAMPED` de **Sellado**.
  - «Sello directo» pasa a ser la transición `[sin reto del tipo] / stampStand()` hacia Sellado.
- **`SUPERADO`, `FALLADO` y `ABANDONADO`** eran estados. Son el valor de `reto_intentos.resultado` con que se cierra el intento, así que pasan a ser efectos de las transiciones que salen de «Intento en curso».
- **Sin numeración en el rombo.** Las guardas de una elección deben ser excluyentes, no tener orden. «Ya tiene el sello» sobraba, porque ese caso ya es el estado Sellado.
- **Volver a escanear desde Disponible o Agotado** se dibuja explícito. Si se quitó el reto del tipo elegido, se sella sin reto, aunque los intentos estuvieran agotados. Antes solo lo explicaba el texto.
- **Sin estado final.** El sello y el agotamiento no se deshacen, pero se puede volver a escanear y el escáner sigue respondiendo.

## Estados

| Estado | Significado | Dónde se guarda |
|---|---|---|
| Sin sello | El asistente aún no ha escaneado el stand. | — |
| Disponible | El stand tiene un reto sin superar y quedan intentos del tipo. El escáner devuelve `CHALLENGE_REQUIRED` con las opciones (quiz, juego o ambos si aún no ha elegido). | Se calcula con `estadoRetosDelAsistente` |
| Intento en curso | Al entrar se guarda el intento con `resultado = 'ABANDONADO'` y `en_curso = 1`. Así, salir o cerrar la app gasta el intento. | `reto_intentos` (`RetoRepository.iniciarIntento`) |
| Sellado | Tiene el sello del stand. Volver a escanearlo da `ALREADY_STAMPED` y no escribe nada. | `user_stamps` |
| Agotado | Ha gastado los intentos del tipo elegido. El escáner devuelve `CHALLENGE_EXHAUSTED` y no hay sello. | Se calcula con `estadoRetosDelAsistente` |

Resultados con que se cierra un intento (`reto_intentos.resultado`): `SUPERADO`, `FALLADO` o `ABANDONADO`. Al cerrarse queda con `en_curso = 0` y `synced = 0`; `syncGamification` lo sube después (`ON CONFLICT (id) DO NOTHING`). Los intentos en curso no se suben.

## Transiciones

| Transición | Evento, guarda y efecto | Dónde |
|---|---|---|
| Sin sello → elección | `escanearStand()`: `processStampScan` comprueba `previewStamp` y después `estadoRetosDelAsistente`. | `domain/nfc/stampScan.ts`, `domain/retos/intentos.ts` |
| elección → Sellado | `[sin reto del tipo] / stampStand()`: el stand no tiene reto, o se quitó el del tipo bloqueado (`SIN_RETO`). | `StampRepository.stampStand` |
| elección → Disponible | `[quedan intentos del tipo] / CHALLENGE_REQUIRED` | `estadoRetosDelAsistente` |
| elección → Agotado | `[sin intentos del tipo] / CHALLENGE_EXHAUSTED` | `estadoRetosDelAsistente` |
| Disponible → Intento en curso | `empezarReto() / iniciarIntento()`: en el quiz, al mostrar la primera pregunta; en el juego, cuando `onListo` avisa de que la partida empezó. Un error antes no gasta intento. | `useRetoStand` |
| Intento en curso → Sellado | `terminar() [superado] / completarReto()`: el móvil corrige sin red; el intento se cierra como `SUPERADO` y el sello se crea en la misma transacción. Sin XP (Spec 17). Si el intento ya no estaba en curso, no se sella. | `StampRepository.completarReto`, `partidaCuestionario.ts`, `correccion.ts` |
| Intento en curso → elección | `terminar() [no superado] / cerrarIntento()` con `FALLADO`. | `useRetoStand.terminar`, `RetoRepository.cerrarIntento` |
| Intento en curso → elección | `abandonar() / cerrarIntento()` con `ABANDONADO`: sale de la pantalla o la desmonta (atrás, cambio de pestaña). | `useRetoStand.abandonar` |
| Intento en curso → elección | Abrir la app `/ cerrarIntentosEnCurso()`: si la app se cerró a mitad, la fila ya tenía `ABANDONADO` pero seguía con `en_curso = 1`; `GamificationProvider` la cierra al montar. | `RetoRepository.cerrarIntentosEnCurso` |
| elección → Disponible | `[quedan intentos del tipo]`: puede volver a jugar desde «Jugar otra vez» o escaneando el stand. | `intentosRestantesDeTipo` |
| elección → Agotado | `[sin intentos del tipo]`: 1 en el quiz y 3 en el juego. | `MAX_INTENTOS_POR_TIPO` (`domain/retos/reto.ts`) |
| Disponible / Agotado → Sellado | `escanearStand() [sin reto del tipo] / stampStand()`: se quitó el reto del tipo elegido. | `estadoRetosDelAsistente` devuelve `SIN_RETO` antes de contar intentos |

## Reglas del límite

- Los intentos se cuentan por persona, stand y tipo de reto (`MAX_INTENTOS_POR_TIPO`: `CUESTIONARIO` 1, `MINIJUEGO` 3).
- Un stand tiene como mucho un reto de cada tipo. El tipo del primer intento bloquea el otro.
- Editar el reto no reinicia los intentos.
- Si se quita el reto del tipo elegido, el stand se sella sin reto al escanearlo. Esto gana sobre «agotado»: `estadoRetosDelAsistente` solo considera los retos del tipo bloqueado y, si no queda ninguno, devuelve `SIN_RETO` antes de contar intentos. Ocurre aunque el stand tenga todavía un reto del otro tipo.
- Los intentos se cuentan con el `reto_intentos` local, que se sube y no se baja: reinstalar la app o cambiar de móvil los reinicia. Es una limitación aceptada en la Spec 13.
