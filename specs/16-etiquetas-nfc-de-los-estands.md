# Spec 16: Etiquetas NFC de los Estands

**Tarea:** TASK-80 - Etiquetas NFC de los estands
**Owner:** @joseluugc
**Rama:** `Joselu`
**Estado:** ✅ Implementada (migración `0021` aplicada en remoto el 2026-12-07 y `verificacion/16_etiquetas_de_estand.sql` todo `true`; dominio, SQLite, sincronización, UI y tests locales); pendiente de validar en dispositivo con NFC real
**Depende de:** Spec 02 (`NfcReader`, `resolveTagUid`, `NfcUidSource`), Spec 04 / TASK-22 (escáner de sellos, `processStampScan`), Spec 07 (sincronización), Spec 12 (fases del evento, `borrar_stand`, `puedeGestionarEvento`), Spec 13 (retos de los stands) y Spec 15 (`nfc_tags` remoto, RLS de la `0018`, `syncPulseras`, `bajarPulseras`)
**Desbloquea:** US-16.1 a US-16.5; sellos, retos y minijuegos con pegatinas reales
**Fecha:** 2026-12-07
**Objetivo:** Que el `STAFF` y el `ADMIN` organizador asignen desde la ficha del estand, sin red, la pegatina NFC física que los asistentes leen para sellar, y que esa asignación llegue a todos los móviles del evento.

---

## 1. Descripción Funcional

Hoy las etiquetas `STAND_POINT` solo existen en el seed (`04:B1:00:00:00:01` a `04:B1:00:00:00:04`), con UID inventados. No hay forma de crearlas desde la app y la bajada de `nfc_tags` (`bajarPulseras`) solo pide `USER_WRISTBAND`. Por eso, con una pegatina real, el escáner de sellos siempre responde «Etiqueta desconocida» y el reto del estand (cuestionario o minijuego) nunca se abre.

Con esta spec:

1. El `STAFF` o el `ADMIN` organizador abre la ficha de un estand en el mapa y pulsa **«Asignar etiqueta NFC»**.
2. Acerca la pegatina al móvil. La app lee solo el **UID de hardware**; no graba nada en la pegatina.
3. La app comprueba en el `nfc_tags` local que ese UID no es la pulsera de nadie ni la pegatina de otro estand del evento.
4. Guarda la asignación en SQLite como `pending`, sin esperar a la red. Si el estand ya tenía una pegatina, la anterior queda liberada (borrado lógico) en la misma transacción.
5. La sincronización sube primero las liberaciones y después las asignaciones. Si el servidor la rechaza (el UID ya está usado en el evento, o el estand ya tiene otra pegatina asignada desde otro móvil), la fila queda borrada con su motivo en `nfc_tags.rechazo` y la ficha lo avisa.
6. Todos los móviles del evento (asistentes, `STAFF` y organizador) bajan las pegatinas de los estands con el mismo cursor que las pulseras. Así el asistente puede sellar sin red.

El asistente no cambia nada: sigue leyendo la pegatina con su móvil en la pestaña «Escáner». La pulsera no interviene en los sellos.

La pegatina se puede asignar, cambiar o quitar **en cualquier fase del evento** (también abierto), para poder sustituir una pegatina perdida o estropeada. Los sellos ya conseguidos no dependen de la pegatina.

---

## 2. Alcance

**Incluido:**

- **Asignar, cambiar y quitar** la pegatina de un estand desde la ficha del estand en `MapScreen`. Solo la ven y la usan el `STAFF` y el `ADMIN` organizador (`puedeGestionarEvento`). Una sola pegatina activa por estand.
- **Identidad por UID de hardware.** Una lectura cuyo uid sale de un texto NDEF (`source = 'NDEF'`) no se acepta, ni al asignar ni al sellar.
- **Sin red.** La asignación y la retirada se guardan `pending` en SQLite y suben con la sincronización.
- **Subida** de liberaciones y asignaciones (`INSERT … ON CONFLICT (id) DO NOTHING` y `UPDATE deleted_at`), con la RLS de la `0018`, que ya permite gestionar los puntos fijos a quien `puede_gestionar_evento`.
- **Bajada** de las pegatinas de los estands del evento junto con las pulseras.
- **Migración remota `0021`:**
  - índice único de una pegatina activa por estand;
  - `borrar_stand` libera la pegatina del estand borrado.
- **Escáner de sellos:**
  - busca la etiqueta dentro del evento activo;
  - rechaza los uid sacados de un texto NDEF.
- **Lector simulado:** opción «Pegatina nueva (simulada)» para probar la asignación en Expo Go, emulador y web.

**Fuera de alcance (specs futuros):**

- **Pegatinas de sala (`ZONE_CHECKPOINT`).** En «Puertas» el `STAFF` elige la sala en pantalla y lee la pulsera de quien entra; ninguna función lee una pegatina de sala. El tipo queda sin uso (solo en el seed y la PoC).
- **Asignación por el `EXHIBITOR`** desde «Mi stand». La RLS no se lo permite y no se amplía.
- **Varias pegatinas por estand.**
- **Grabar o bloquear la pegatina** (`yourway:w:<uid>`, `makeReadOnly`).
- **Liberar las pegatinas al finalizar el evento.** Los UID son únicos por evento, así que se pueden reutilizar en otro evento sin liberarlas.

---

## 3. Modelo de Datos

No hay tablas ni columnas nuevas: `nfc_tags` (local y remoto) ya tiene `type = 'STAND_POINT'`, `stand_id`, `evento_id`, `deleted_at`, y en local `sync_status` (`'pending' | 'synced'`) y `rechazo`.

### Supabase — `supabase/migrations/0021_etiquetas_de_estand.sql`

```sql
-- Una pegatina activa por estand.
CREATE UNIQUE INDEX IF NOT EXISTS nfc_tags_punto_por_stand
  ON public.nfc_tags (stand_id)
  WHERE type = 'STAND_POINT' AND deleted_at IS NULL;

-- borrar_stand (0011) libera también su pegatina:
--   UPDATE public.nfc_tags SET deleted_at = v_deleted_at
--   WHERE type = 'STAND_POINT' AND stand_id = p_stand_id AND deleted_at IS NULL;
-- (CREATE OR REPLACE con el cuerpo de la 0011 más esa sentencia.)
```

Ya existen y no cambian:

- `nfc_tags_uid_por_evento`: un UID activo por evento.
- `fijar_evento_nfc_tag`: fija `evento_id` a partir del `stand_id`.
- Políticas `nfc_tags_insert` y `nfc_tags_update` (`type <> 'USER_WRISTBAND' AND puede_gestionar_evento(evento_id)`).

El cliente nunca envía `evento_id` ni `updated_at`.

Se refleja en `supabase/schema.sql` (si existe) y en `supabase/README.md`.

### Verificación — `supabase/verificacion/16_etiquetas_de_estand.sql`

Casos `true`/`false` para estas comprobaciones:

- El `STAFF` inserta y libera una pegatina de un estand de su evento.
- El `ADMIN` organizador también puede.
- Un `ATTENDEE` no puede (`42501`).
- El `EXHIBITOR` no puede.
- Ni siquiera el `STAFF` de otro evento puede.
- Una segunda pegatina activa del mismo estand → `23505`.
- Un UID que ya es pulsera en el evento → `23505`.
- El mismo UID en otro evento se acepta.
- `borrar_stand` deja la pegatina con `deleted_at`.
- Un `ATTENDEE` lee las pegatinas de su evento.

### Dispositivo — migración al final de `MIGRATIONS` (`initializeDatabase.ts`)

- Índice único parcial `idx_nfc_tags_punto_por_stand ON nfc_tags(stand_id) WHERE type = 'STAND_POINT' AND deleted_at IS NULL`. Antes de crearlo, la migración deja con borrado lógico los duplicados y conserva el más antiguo.
- Borrar los cursores `nfc_tags:%` de `local_sync_state`. Así la siguiente bajada, que ya incluye los estands, es completa.

### Motivos de rechazo de una pegatina (`nfc_tags.rechazo`)

| Código remoto | Motivo | Mensaje en la ficha |
| --- | --- | --- |
| `23505` por `nfc_tags_uid_por_evento` | `ETIQUETA_EN_USO` | «Esta pegatina ya está asignada en el evento. Asigna otra.» |
| `23505` por `nfc_tags_punto_por_stand` | `ESTAND_CON_OTRA_ETIQUETA` | «Otro móvil asignó antes otra pegatina a este estand.» |
| `42501` / `23514` | `NO_PERMITIDA` | «No tienes permiso para asignar pegatinas en este evento.» |

Un `23503` (el estand aún no ha subido) o un error de red dejan la fila `pending`.

---

## 4. Plan de Implementación

Cada paso deja la app funcionando, con lint, `tsc --noEmit`, `test:domain` y `npm test` en verde.

1. **Migración remota `0021`.**
   - Escribir el fichero y `verificacion/16_etiquetas_de_estand.sql`.
   - Aplicarla en el proyecto remoto con el MCP de Supabase.
   - Pasar la verificación.
   - Anotarlo en `CLAUDE.md` y `supabase/README.md`.
2. **Dominio `src/domain/nfc/etiquetaEstand.ts`.** Puro, sin red ni Expo.
   - `asignarEtiquetaEstand(deps, { eventoId, standId })`:
     1. Lee con `reader.readTag()`; rechaza `source = 'NDEF'`.
     2. Decide con el `nfc_tags` local del evento.
     3. Guarda con el repositorio.
   - Resultados posibles: `ASIGNADA`, `YA_ASIGNADA`, `PULSERA_DE_PERSONA`, `ETIQUETA_DE_OTRO_ESTAND` (con el nombre del estand), `LECTURA_NO_VALIDA`, `CANCELADA`, `NFC_NO_DISPONIBLE`, `ERROR_LECTURA`.
   - `quitarEtiquetaEstand`.
   - `describirAsignacion`: texto, vibración y anuncio de accesibilidad, como `describirVinculacion`.
   - Tests en `tests/etiquetaEstand.test.mjs`.
3. **Persistencia `src/database/EtiquetaEstandRepository.ts`.**
   - `etiquetaDeStand` (activa, o la última rechazada para mostrar el aviso).
   - `buscarEtiquetaActiva(eventoId, uid)` (reutiliza la consulta de `PulseraRepository`).
   - `guardarAsignacion`: en una transacción, libera la anterior e inserta la nueva `pending`.
   - `quitar`, `pendientes`, `marcarSincronizada` y `rechazar`.
   - Migración local al final de `MIGRATIONS`.
4. **Sincronización.**
   - `src/domain/nfc/syncEtiquetasEstand.ts` sube liberaciones y después asignaciones, y clasifica los errores (tabla de la sección 3).
   - Adaptador en `src/sync/supabaseEtiquetasEstandRemote.ts`.
   - Se llama desde `SyncProvider` tras el mapa, porque el estand debe existir en remoto.
   - `bajarPulseras` y su adaptador pasan a pedir `type IN ('USER_WRISTBAND', 'STAND_POINT')`. Las filas `STAND_POINT` se aplican con `stand_id` y sin pisar las `pending`.
   - Tests en `tests/syncEtiquetasEstand.test.mjs` y ampliación de `tests/syncPulseras.test.mjs`.
5. **Interfaz.**
   - Bloque «Etiqueta NFC» en la ficha del estand de `MapScreen`, en un componente nuevo `src/components/EtiquetaNfcEstand.tsx`. Solo se muestra si `puedeGestionarEvento`.
   - Estados que muestra:
     - «Sin etiqueta»;
     - «Asignada · …<últimos 4 del UID>»;
     - «Pendiente de sincronizar»;
     - «Rechazada: <motivo>».
   - Botones «Asignar etiqueta NFC» / «Cambiar etiqueta», «Quitar etiqueta» (con confirmación) y «Cancelar» durante la lectura.
   - Hook `src/hooks/useEtiquetaEstand.ts`.
   - Tras asignar o quitar, se llama a `requestSync()`.
6. **Escáner de sellos.**
   - `processStampScan` resuelve el uid con `buscarEtiquetaActiva(eventoId, uid)`.
   - Una lectura con `source = 'NDEF'` da `READ_FAILED` con `UNREADABLE`.
   - Se ajustan `tests/stampScanner.test.mjs` y `useStampScanner`.
7. **Lector simulado.** «Pegatina nueva (simulada)» en `SimulatedNfcPicker` devuelve un UID aleatorio con `source = 'SIMULATED'`.
8. **Documentación y prueba en dispositivo.**
   - Actualizar `CLAUDE.md`: arquitectura, sincronización, migraciones aplicadas y la nota de la Spec 15 que decía que las pegatinas no se podían crear.
   - Actualizar el diagrama ER del `README.md` si hace falta.
   - Probar en un móvil físico: asignar una pegatina real y que otro móvil, sin red tras sincronizar, selle ese estand y se le abra su reto.

---

## 5. Historias de Usuario

### [US-16.1] Asignar la pegatina NFC a un estand (TASK-80)

**Como** `STAFF` o `ADMIN` organizador, **quiero** leer una pegatina con mi móvil desde la ficha del estand **para** que los asistentes puedan sellar ese estand.

- [ ] El bloque «Etiqueta NFC» solo aparece en la ficha del estand para el `STAFF` y el `ADMIN` organizador del evento; el `EXHIBITOR`, los asistentes y el `USER` no lo ven.
- [ ] Al leer una pegatina nueva, se guarda en `nfc_tags` local como `STAND_POINT` del estand, con `evento_id` del evento y `sync_status = 'pending'`, sin red.
- [ ] No se escribe nada en la pegatina (no se llama a `writeWristband`).
- [ ] Una pegatina que en el `nfc_tags` local es la pulsera de alguien del evento se rechaza con «Es la pulsera de una persona» y no se guarda nada.
- [ ] Una pegatina que ya es de otro estand del evento se rechaza indicando el nombre de ese estand.
- [ ] Volver a leer la pegatina que ya tiene el estand da «Esta pegatina ya es la de este estand» y no crea otra fila.
- [ ] Una lectura con `source = 'NDEF'` o sin UID válido da «No se puede usar esta etiqueta» y no guarda nada.
- [ ] Se puede asignar con el evento en preparación y con el evento abierto.
- [ ] Cada resultado tiene texto, icono, vibración y anuncio de lector de pantalla.

### [US-16.2] Cambiar o quitar la pegatina de un estand (TASK-80)

**Como** `STAFF` o `ADMIN` organizador, **quiero** cambiar o retirar la pegatina de un estand **para** sustituir una pegatina perdida o estropeada.

- [ ] «Cambiar etiqueta» deja la anterior con `deleted_at` y `pending`, e inserta la nueva `pending`, en una sola transacción.
- [ ] «Quitar etiqueta» pide confirmación y deja la actual con `deleted_at` y `pending`.
- [ ] Tras cambiarla, leer la pegatina antigua en el escáner da «Etiqueta desconocida».
- [ ] En local nunca hay dos `STAND_POINT` activas del mismo estand (índice único parcial).

### [US-16.3] Sincronizar las pegatinas con todos los móviles del evento (TASK-80)

**Como** asistente, **quiero** tener en mi móvil las pegatinas de los estands **para** sellar sin conexión.

- [ ] La subida envía primero las liberaciones y después las asignaciones, sin `evento_id` ni `updated_at`.
- [ ] Un `23505`, `42501` o `23514` deja la fila borrada en local con su motivo en `rechazo`, y la ficha lo muestra.
- [ ] Un `23503` o un error de red dejan la fila `pending`, y se reintenta en la siguiente sincronización.
- [ ] La bajada trae las `STAND_POINT` del evento (activas y liberadas) con el cursor `nfc_tags:<evento_id>`, sin pisar filas `pending`.
- [ ] Tras la migración local, la primera bajada es completa y trae también las pegatinas creadas antes de esta spec.
- [ ] Un asistente que sincronizó y luego pasa a modo avión sella un estand con su pegatina real.

### [US-16.4] Sellar solo con pegatinas del evento y por su UID físico (TASK-80)

**Como** organizador, **quiero** que el escáner no acepte etiquetas copiadas ni de otro evento **para** que los sellos sean fiables.

- [ ] `processStampScan` resuelve la etiqueta solo entre las activas del evento activo.
- [ ] El mismo UID asignado en otro evento no sella en este.
- [ ] Una lectura con `source = 'NDEF'` devuelve `READ_FAILED` (`UNREADABLE`) y no sella.
- [ ] Con la pegatina asignada, si el estand tiene un reto sin superar, el escáner devuelve `CHALLENGE_REQUIRED` y «Empezar reto» abre `reto/[standId]`.

### [US-16.5] Liberar la pegatina al borrar un estand (TASK-80)

**Como** `STAFF`, **quiero** que borrar un estand libere su pegatina **para** reutilizarla en otro.

- [ ] `borrar_stand` deja con `deleted_at` la `STAND_POINT` activa del estand, en la misma transacción.
- [ ] Tras sincronizar, la pegatina se puede asignar a otro estand del evento sin rechazo.

---

## 6. Decisiones Tomadas y Descartadas

- **Sí:** asignan el `STAFF` y el `ADMIN` organizador desde la ficha del estand en el mapa. Coincide con quién gestiona los estands y con la RLS de la `0018` (`puede_gestionar_evento`).
- **No:** que asigne el `EXHIBITOR` desde «Mi stand». Habría que ampliar la RLS y el expositor podría mover el punto de sellado.
- **Sí:** sin red, con la fila `pending` y el rechazo del servidor guardado en `rechazo`, igual que «Mi pulsera» (Spec 15). Sigue la regla offline-first.
- **No:** red obligatoria. Daría el conflicto al momento, pero rompe la regla offline-first y deja sin poder arreglar una pegatina en un recinto sin cobertura.
- **Sí:** solo el UID de hardware, sin grabar nada. Vale cualquier pegatina, aunque no admita NDEF, y el UID no se puede copiar.
- **No:** grabar `yourway:w:<uid>`. Exige pegatinas NDEF y el texto se puede copiar a otra etiqueta.
- **Sí:** el escáner de sellos deja de aceptar uid sacados de un texto NDEF, igual que las puertas (US-15.6).
- **Sí:** una pegatina activa por estand, que se puede cambiar o quitar.
- **No:** varias pegatinas por estand. Complica la ficha y la unicidad, y ningún caso actual lo necesita.
- **Sí:** se puede asignar en cualquier fase del evento. Una pegatina perdida con el evento abierto tiene que poder sustituirse.
- **No:** solo en preparación (como borrar estands). Con el evento abierto no habría forma de arreglarlo.
- **Sí:** `borrar_stand` libera la pegatina (migración `0021`), como ya hace con los logros. Si no, el UID quedaría ocupado en el evento.
- **Sí:** las pegatinas bajan con las pulseras (mismo cursor y paginación de `bajarPulseras`). Así no se duplica la lógica de bajada. Se borran los cursores `nfc_tags:%` para que la primera bajada sea completa.
- **No:** bajarlas con el snapshot del mapa. El snapshot no es incremental y `nfc_tags` ya tiene su cursor.
- **No (fuera de alcance):** pegatinas de sala (`ZONE_CHECKPOINT`). En «Puertas» el `STAFF` elige la sala y lee la pulsera, así que una pegatina en la sala no aporta nada. El tipo queda sin uso; se podrá retirar en otra spec.

---

## 7. Riesgos Identificados

| Riesgo | Mitigación |
| --- | --- |
| Dos móviles asignan sin red la misma pegatina a estands distintos, u otra pegatina al mismo estand | El servidor acepta la primera que sube y rechaza la otra con `23505`. La ficha muestra el motivo y pide asignar otra. |
| Un asistente no ha sincronizado desde que se asignó o cambió la pegatina | El escáner responde «Etiqueta desconocida». La sincronización se lanza al abrir la app y al recuperar la red. Se recomienda asignar las pegatinas antes de abrir el evento. |
| La asignación se sube antes que el estand creado sin red | `23503` deja la fila `pending`. La subida va después de la del mapa, en la misma sincronización. |
| Borrar los cursores `nfc_tags:%` fuerza a bajar de nuevo todas las pulseras | Son pocas filas por evento y se bajan por páginas. Solo ocurre una vez. |
| En iOS la sesión `NfcA` no da UID con algunas pegatinas | La lectura sale `UNREADABLE` y la ficha lo indica. Se prueba en dispositivo en el paso 8 y se recomiendan pegatinas NTAG21x. |
| El seed usa UID inventados para las `STAND_POINT` | Se mantienen para el simulador. Para la demo con pegatinas reales, se reasignan desde la ficha. |

## Lo que **no** incluye este spec

- Pegatinas de sala (`ZONE_CHECKPOINT`) ni su retirada del modelo.
- Asignación por el `EXHIBITOR`.
- Varias pegatinas por estand.
- Grabar, firmar o bloquear las pegatinas.
- Liberar pegatinas al finalizar el evento.
