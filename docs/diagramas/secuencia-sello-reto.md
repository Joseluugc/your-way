# Secuencia: sellar un stand con reto

Diagrama de secuencia de cómo se consigue el sello de un stand que tiene reto (TASK-74, Spec 13, cambiada por la Spec 17). Va en el **Anexo II** de la memoria.

Está dibujado en UML con Visual Paradigm Online y exportado a [`secuencia-sello-reto.png`](secuencia-sello-reto.png) (escala 200 %, borde 160 y margen superior, para que la marca de agua del plan gratuito no tape nada). No está guardado en un workspace de Visual Paradigm: para cambiarlo hay que redibujarlo y volver a exportarlo.

![Secuencia del sello de un stand con reto](secuencia-sello-reto.png)

**Pie de figura:** *Figura X. Diagrama de secuencia del sello de un stand con reto: el móvil decide si se supera el reto y guarda el intento y el sello en SQLite, sin red; después se sincroniza con Supabase.*

## Cómo leerlo

- Cada **línea de vida** es un participante, con la notación `:Tipo`, y el tiempo avanza hacia abajo. Los rectángulos estrechos son **barras de activación**: el participante está ejecutando.
- Tipos de mensaje:
  - Línea continua con **punta llena**: llamada síncrona.
  - Línea continua con **punta abierta**: mensaje asíncrono (acciones de la persona, la navegación a la pantalla del reto, `sincronizar()`, que no se espera, y `publish` al bus de eventos).
  - Línea **discontinua**: respuesta.
- Los mensajes van numerados para enlazarlos con la tabla de pasos.
- Los **autoenvíos** (13, 26 y 33) son cálculos del propio participante, sin red ni base de datos.
- Fragmentos combinados:
  - El primer **`alt`** separa lo que decide `estadoRetosDelAsistente`: intentos agotados, reto quitado o reto pendiente.
  - El **`alt`** anidado separa el reto superado del fallado.
  - El **`critical`** marca la transacción de SQLite de `completarReto`: sus tres escrituras ocurren juntas o no ocurre ninguna.
  - El **`opt [hay conexión y sesión]`** contiene la sincronización, que solo ocurre con red.
- Las **notas** aclaran lo que no es un mensaje.

## Cambios respecto a la versión en Mermaid

- **Líneas de vida.** Ahora son objetos (`:stampScan`, el módulo `domain/nfc/stampScan.ts`, en lugar de la función «processStampScan (dominio)»). Llevan barras de activación.
- **Una llamada por mensaje.** «getRetosDeStand y getIntentosDelStand» eran dos operaciones en un mensaje. Ahora son dos llamadas con su respuesta (9 a 12). Las lecturas de los repositorios ya no bajan a `:SQLite local`, para no duplicar mensajes; lo dice una nota. Las escrituras sí se dibujan.
- **Respuestas que faltaban.** `stampStand` devuelve `NEW_STAMP` a `:stampScan` y este al escáner (18 y 19). `iniciarIntento` devuelve el `intentoId` (31) y `cerrarIntento`, el cierre (44).
- **Transacción.** Era un recuadro de color con una nota. Ahora es un fragmento `critical`.
- **Aviso flotante y vibración.** Eran una nota. Ahora son el mensaje asíncrono `publish(HapticFeedbackRequested, RecompensaConseguida)` hacia `:EventBus` (40), como en el diagrama de puertas.
- **Quién lanza la sincronización.** Antes no había mensaje hacia `:syncGamification`. Ahora `:RetoStandScreen` envía `sincronizar()` (39) justo después de `completarReto`, que es el orden del código (`useRetoStand`).
- **«Sin conexión».** Era un operando de `alt` con un autoenvío que no hacía nada. Ahora es un `opt [hay conexión y sesión]`, y lo que pasa sin red queda en una nota debajo.
- **Sincronización completa.** Se añaden la escritura de lo bajado (48) y la lectura de las filas pendientes (49 y 50) antes de subirlas. La subida usa `upsert` con `ignoreDuplicates`, que equivale a `ON CONFLICT … DO NOTHING`.

## Pasos

| Pasos | Qué ocurre | Dónde |
|---|---|---|
| 1–6 | El escáner lee el UID de hardware de la pegatina y la busca solo entre las activas del evento. Un uid sacado de un texto NDEF se rechaza (Spec 16). | `useStampScanner`, `processStampScan`, `NfcTagRepository.findByUidInEvent` |
| 7–8 | `previewStamp` comprueba, sin escribir, que el stand está activo y que aún no tiene el sello. Ya sellado o no disponible tienen prioridad sobre el reto. | `StampRepository`, `domain/gamification/stamp.ts` |
| 9–13 | Se leen los retos del stand (uno por tipo como mucho) y los intentos del asistente, y `estadoRetosDelAsistente` decide. | `RetoRepository`, `domain/retos/intentos.ts` |
| 14–15 | `AGOTADO`: si gastó los intentos del tipo elegido, devuelve `CHALLENGE_EXHAUSTED` y no hay sello. | `processStampScan` |
| 16–19 | `SIN_RETO`: si se quitó el reto del tipo elegido, se sella directamente con `stampStand`, como en un stand sin reto. | `processStampScan`, `StampRepository.stampStand` |
| 20–23 | `PENDIENTE`: devuelve `CHALLENGE_REQUIRED`. Con un reto, el botón es «Empezar reto». Con quiz y juego, «Hacer quiz (1 intento)» o «Jugar (3 intentos)», pero solo si aún no ha empezado ninguno: tras el primer intento, `estadoRetosDelAsistente` solo ofrece el tipo ya elegido (`tipoBloqueado`). La pantalla abre la ruta del reto con el tipo elegido. | `ScannerScreen`, `retoPendiente.opciones` |
| 24–27 | `useRetoStand` vuelve a comprobar el sello y el reto: abrir la ruta con un tipo bloqueado no permite jugarlo. Después enseña la intro con «Intento N de M». | `useRetoStand` |
| 28–31 | **El intento se guarda al empezar** como `ABANDONADO` y `en_curso = 1`: en el quiz al mostrar la primera pregunta y en el juego con `onListo`. Salir o cerrar la app lo gasta. | `RetoRepository.iniciarIntento` |
| 32–33 | El móvil corrige el quiz o compara la puntuación del juego con la mínima, sin red. | `partidaCuestionario.ts`, `correccion.ts` |
| 34–38 | **Superado**: `completarReto` cierra el intento como `SUPERADO` y crea el sello y los logros del stand en una sola transacción. Si el intento ya no estaba en curso, no se sella nada. Superar el reto no da XP (Spec 17). | `StampRepository.completarReto`, `domain/gamification/completarReto.ts` |
| 39–41 | Se lanza `sincronizar()` sin esperarla, se publican la vibración y `RecompensaConseguida` (el aviso flotante del sello y de cada logro) y la pantalla muestra «¡Reto superado!». | `useRetoStand`, `stamp.ts`, `recompensas.ts` |
| 42–45 | **Fallado**: el intento se cierra con `resultado = 'FALLADO'` y `en_curso = 0`, y la pantalla muestra los intentos que quedan del mismo tipo. | `RetoRepository.cerrarIntento`, `intentosRestantesDeTipo` |
| — | `sincronizar()` también se llama desde el escáner tras un sello directo (19), y `GamificationProvider` sincroniza al montar y al recuperar la red, así que los intentos `FALLADO` y `ABANDONADO`, que no dan sello, también suben. Sin conexión o sin sesión, todo queda con `synced = 0`. | `GamificationProvider`, `syncGamification` |
| 46–48 | Con conexión, `syncGamification` baja primero los sellos y logros del miembro y el ranking (RPC `ranking_stands`) y los guarda en SQLite. | `syncGamification`, `supabaseGamificationRemote` |
| 49–55 | Lee las filas pendientes y las sube: primero los sellos, porque `consultar_premio` y `entregar_premio` los cuentan en el servidor; luego los intentos cerrados (`en_curso = 0`) y los logros. Un `42501` o `23514` descarta la fila; las confirmadas o descartadas quedan con `synced = 1`. `evento_id` lo fija un trigger del servidor. | `syncGamification`, `supabaseGamificationRemote` |

## Participantes

| Participante | Archivo |
|---|---|
| Asistente | `ATTENDEE`, `VIP` o `EXHIBITOR` del evento (pestaña Escáner) |
| `:ScannerScreen` | `src/screens/ScannerScreen.tsx` (con `src/hooks/useStampScanner.ts`) |
| `:NfcReader` | `src/domain/nfc/nfcReader.ts` (puerto; adaptadores en `src/nfc/`) |
| `:stampScan` | `src/domain/nfc/stampScan.ts` (`processStampScan`) |
| `:RetoStandScreen` | `src/screens/RetoStandScreen.tsx` (con `src/hooks/useRetoStand.ts`) |
| `:EventBus` | `src/domain/events/eventBus.ts` (`AvisosRecompensaProvider` muestra el aviso; `GamificationProvider` convierte `HapticFeedbackRequested` en vibración) |
| `:RetoRepository` | `src/database/RetoRepository.ts` |
| `:StampRepository` | `src/database/StampRepository.ts` (`previewStamp`, `stampStand`, `completarReto`) |
| `:SQLite local` | Tablas `nfc_tags`, `stand_retos`, `reto_intentos`, `user_stamps` y `user_achievements` |
| `:syncGamification` | `src/domain/gamification/syncGamification.ts`, lanzado por `GamificationProvider` |
| `:Supabase` | `src/sync/supabaseGamificationRemote.ts` (`uploadUserStamps`, `uploadRetoIntentos`, `uploadUserAchievements`) |

## Simplificaciones del diagrama

- `syncGamification` también sube y baja las valoraciones (Spec 14a) y marca cada tabla como sincronizada justo después de subirla. Aquí solo salen las tablas de este flujo, y `markSynced` aparece una vez al final.
- La lectura de la pegatina (5–6) la hace `NfcTagRepository`, que no tiene línea de vida propia: el mensaje va directo a `:SQLite local`.

## Limitaciones aceptadas

Son decisiones de la Spec 13 (apartado de decisiones y riesgos), no fallos del diagrama:

- **El móvil decide si se supera el reto.** Es la única forma de jugar sin red. Una RPC de validación en el servidor rompería el modo offline. La RLS de `user_stamps` (0017) solo exige que el sello sea propio y de un miembro del evento: no comprueba que exista un intento `SUPERADO`. Quien llame a Supabase directamente puede sellar sin jugar, y esos sellos cuentan para `consultar_premio` y `entregar_premio`.
- **Los intentos se suben, pero no se bajan.** El límite por tipo se cuenta con el `reto_intentos` local. Reinstalar la app, borrar sus datos o cambiar de móvil reinicia los intentos. También se pierde un intento con `en_curso = 1` si se desinstala la app antes de volver a abrirla. Los intentos cerrados quedan en el servidor por si una spec futura los baja.
- **`trivia_result = 'SKIPPED'` en todos los sellos.** La Micro-Trivia ya no existe y el campo se mantiene por compatibilidad (0017). Un sello con reto no se distingue por ese campo: se distingue por su intento `SUPERADO` en `reto_intentos`.
