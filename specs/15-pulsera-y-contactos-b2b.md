# Spec 15: Pulsera Personal y Contactos B2B

**Tarea:** Spec 15 - Pulsera y contactos B2B (número de TASK por asignar)
**Owner:** @Hugo2-2
**Rama:** `Hugo`
**Estado:** 📝 Borrador
**Depende de:** Spec 02 (`NfcReader`, `resolveTagUid`, `NfcUidSource`), Spec 05 (US-5.1 y US-5.2, `DoorAccessScreen`), Spec 07 (sincronización), Spec 08 (sesión y perfil activo) y Spec 09b (membresía, abandonar y finalizar)
**Desbloquea:** US-15.1 a US-15.7
**Fecha:** 2026-12-06
**Objetivo:** Que cada miembro de un evento vincule su propia pulsera NFC desde su móvil y que esa pulsera sirva para que otra persona, con su móvil y sin conexión, guarde su contacto o le deje pasar por una puerta.

---

## 1. Descripción Funcional

Se entra al evento con QR o código (Spec 09b). Después, el miembro acerca su pulsera a **su propio móvil**. La app lee el UID físico y comprueba en el `nfc_tags` local que no es de otra persona. Si no lo es, escribe en la pulsera un registro NDEF de Your Way con su `user_id` y el `evento_id` y guarda la vinculación en el `nfc_tags` local como pendiente, sin esperar a la red. La sincronización la sube por la RLS de la `0018`; si el servidor la rechaza, la vinculación queda anulada y «Mi pulsera» lo avisa. La pulsera no lleva ningún dato personal.

Una pulsera que ya es de otro miembro del mismo evento se rechaza. Si el miembro pierde la suya, vincula otra y la anterior deja de valer. Al abandonar el evento, o cuando el organizador lo finaliza, la vinculación se libera y la pulsera se puede vincular de nuevo.

La pulsera solo sirve para que **otro móvil** la lea. Dos pulseras no se leen entre sí.

- **Contactos B2B.** Cualquier miembro lee con su móvil la pulsera de otro y crea un lead en SQLite, sin red, con el `user_id` del registro NDEF. El nombre, la empresa y el LinkedIn del contacto llegan con la sincronización y solo los ve quien escaneó. Cada persona decide en «Mi pulsera» si comparte su empresa y su LinkedIn; el nombre se comparte siempre.
- **Puertas.** El `STAFF` lee la pulsera en `DoorAccessScreen`. El `user_id` sale del registro NDEF. Solo se acepta si en la base local esa pulsera (por su UID físico) está vinculada a ese mismo `user_id` en el evento. El permiso se valida con el rol de esa persona guardado en la base local, nunca con lo que diga la pulsera.

Vincular la pulsera es opcional: un móvil sin NFC puede seguir usando la app. El pasaporte muestra el aviso «Vincula tu pulsera» hasta que el miembro la vincula.

Los sellos no cambian: el asistente lee con su móvil la etiqueta fija del estand (`STAND_POINT`, TASK-22).

---

## 2. Alcance

**Incluido:**

- **Registro NDEF de Your Way, versión `p1`.** Lo codifica y lo interpreta el dominio (`src/domain/nfc/pulseraNdef.ts`). No sustituye a `yourway:w:<uid>` de la Spec 02, que sigue identificando los puntos fijos.
- **Escritura del registro (`NfcReader.writeWristband`).** Tiene adaptador real (`react-native-nfc-manager`), adaptador simulado y adaptador automático.
- **Vinculación sin red** (decisión del 2026-12-07, sustituye a la RPC `vincular_pulsera`). Se guarda pendiente en SQLite y sube con `INSERT` y `UPDATE` de `deleted_at`, que la RLS de la `0018` ya permite. Sirve también para revincular.
- **Liberación.** Al abandonar, la app libera la pulsera propia (borrado lógico pendiente que sube la sincronización). Al finalizar, `finalizar_evento` debe borrar lógicamente las pulseras del evento (pendiente).
- **Modelo remoto de `nfc_tags`.**
  - Nueva columna `evento_id`.
  - Unicidad por evento: el mismo UID solo una vez en cada evento, y una sola pulsera activa por miembro.
  - RLS por tipo de etiqueta.
- **Modelo remoto de `leads`.**
  - Nuevas columnas `evento_id` y `tag_uid`.
  - Un lead por pareja y evento.
  - RLS del que escanea.
  - Comprobación en el servidor de que la pulsera leída era la de esa persona.
- **Datos de contacto.**
  - Nueva columna `users.compartir_contacto`.
  - Nueva RPC `contactos_de_mis_leads`.
  - Nueva RPC `mi_contacto`.
  - Restricción de la RLS de `users`: se revoca `SELECT` sobre `company` y `linkedin_url`, y las filas solo son visibles para la propia persona y para quien comparte evento con ella.
- **Modelo local.**
  - `nfc_tags` y `leads` se reconstruyen con `evento_id`, borrado lógico y los datos de contacto.
  - Hay una migración nueva al final de `MIGRATIONS`.
- **Sincronización.**
  - `nfc_tags` y los miembros del evento bajan con el snapshot del mapa.
  - `syncLeads` sube los leads pendientes, baja los propios y actualiza sus datos de contacto.
- **Pantalla `MiPulseraScreen` (ruta `pulsera`).**
  - Muestra el estado de la vinculación.
  - Permite vincular y revincular.
  - Incluye la tarjeta de contacto: empresa, LinkedIn y el interruptor de compartir.
- **Pestaña `contactos` (`ContactosScreen`).** Sirve para leer pulseras y ver la lista de contactos. La ven todos los perfiles miembros del evento: `STAFF`, `ATTENDEE`, `VIP` y `EXHIBITOR`.
- **Control de puertas.** `readWristband` (en `domain/b2b/doorAccess.ts`, compartido con `SalidaPremioScreen`) pasa a identificar a la persona por el registro NDEF cruzado con el UID.

**Fuera de alcance (specs futuros):**

- **Sellos de los estands.** `processStampScan`, `StampRepository` y la lectura del `STAND_POINT` no cambian.
- **Acreditación de pulseras en la puerta por el `STAFF`.** Era la US-02.3 de la Spec 02 y queda sin efecto.
- **Alta desde la app de las etiquetas `STAND_POINT` y `ZONE_CHECKPOINT`.** Hoy solo existen en el seed. Esta spec las baja al móvil, pero no da una forma de crearlas.
- **Más acciones sobre los leads.** Borrar o editar un lead, añadirle notas, exportarlos (CSV, CRM) y avisar a la persona escaneada.
- **Bloqueo de la pulsera con `makeReadOnly` y firma criptográfica del registro.**
- **Ocultar `email` y `name` al resto de miembros del evento.**

---

## 3. Modelo de Datos

### Supabase — tablas y RLS: `supabase/migrations/0018_pulseras_y_leads.sql` (implementada)

Reflejada en `schema.sql` (sección 21). Resumen:

- **`nfc_tags`.**
  - Nueva columna `evento_id`, que fija el trigger `fijar_evento_nfc_tag`: el del estand o la sala en los puntos fijos y, si una pulsera llega sin evento, el de la membresía activa de su dueño.
  - Normalización con `normalizar_uid` (hexadecimal en mayúsculas, sin separadores).
  - `nfc_tags_uid_por_evento`: un UID físico tiene como mucho una etiqueta activa en cada evento. En otro evento se puede reutilizar.
  - `nfc_tags_pulsera_por_miembro`: cada miembro tiene como mucho una pulsera activa por evento.
  - `CHECK nfc_tags_activa_completa`: una etiqueta activa tiene evento y un solo destino coherente con su tipo.
  - Se elimina la unicidad global `nfc_tags_uid_key`.
  - Las filas antiguas sin evento, incoherentes o duplicadas quedan con borrado lógico; se conserva la más antigua.
- **RLS de `nfc_tags`.** Sustituye a las políticas genéricas `USING (true)`.
  - `SELECT`: cada persona lee sus pulseras, y los miembros activos y el organizador leen todas las etiquetas de su evento, también las borradas, para sincronizar las bajas.
  - `INSERT`:
    - Pulsera: solo con `user_id = auth.uid()` en un evento del que se es miembro activo.
    - Punto fijo: solo si se cumple `puede_gestionar_evento`.
  - `UPDATE`: la propia pulsera o los puntos fijos de quien gestiona el evento.
  - El trigger `proteger_pulsera` impide, desde la API, cambiar el UID, el dueño, el tipo o el evento de una pulsera, y reactivar una liberada. Solo deja liberarla (`deleted_at`). No afecta a las RPC `SECURITY DEFINER`.
  - Sin `DELETE`.
- **`leads`.**
  - Nuevas columnas `evento_id` y `tag_uid` (UID de la pulsera leída).
  - `scanned_at` pasa a `timestamptz NOT NULL`, porque la hora la pone el móvil sin conexión.
  - `CHECK leads_activo_completo`: un lead activo tiene evento, `tag_uid`, quien escanea y escaneado, y no es a uno mismo.
  - `leads_un_contacto_por_evento`: el mismo contacto, una sola vez por evento.
  - Los leads antiguos sin evento quedan con borrado lógico.
- **RLS de `leads`.**
  - `INSERT`: solo con `scanner_user_id = auth.uid()`, siendo miembro activo del evento. Además, `lead_valido` comprueba que el escaneado también es miembro activo y que `tag_uid` era su pulsera en ese evento cuando se leyó, aunque después la liberara.
  - `SELECT`: solo los leads propios.
  - Sin `UPDATE` ni `DELETE`.
  - La subida usa `ON CONFLICT (id) DO NOTHING`, que no necesita `UPDATE`.

### Supabase — propuesta original (aplicada en la `0020` y la `0025`, con los cambios de la sección 6)

```sql
-- La vinculación no necesita RPC: se hace sin red y sube con INSERT/UPDATE por la RLS de la
-- 0018 (decisión del 2026-12-07). Al abandonar, la app libera la pulsera propia del mismo modo.

-- ── Liberación al finalizar (US-15.3) ────────────────────────────────────
-- finalizar_evento(p_evento_id): además, UPDATE nfc_tags SET deleted_at = now()
--   WHERE type = 'USER_WRISTBAND' AND evento_id = p_evento_id AND deleted_at IS NULL;

-- ── users: datos de contacto (US-15.5) ───────────────────────────────────
-- Va con el cambio de las consultas de la app que hoy piden company y linkedin_url
-- (supabaseMapDataSource): si se aplicara antes, la sincronización del mapa fallaría.
ALTER TABLE users ADD COLUMN compartir_contacto boolean NOT NULL DEFAULT true;

-- Nadie lee company ni linkedin_url de otra persona por la API: solo por las RPC.
REVOKE SELECT ON users FROM authenticated;
GRANT SELECT (id, name, email, role, compartir_contacto, created_at, updated_at, deleted_at)
  ON users TO authenticated;

-- Filas visibles: la propia y las de quien comparte evento (miembro activo u organizador).
CREATE FUNCTION comparte_evento_con(p_user_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ ... $$;
DROP POLICY users_select ON users;
CREATE POLICY users_select ON users FOR SELECT TO authenticated
  USING (id = auth.uid() OR comparte_evento_con(id));

-- Lectura de la propia tarjeta (la escritura sigue por la policy users_update).
CREATE FUNCTION mi_contacto() RETURNS jsonb  -- { company, linkedin_url, compartir_contacto }
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ ... $$;

-- Datos de contacto de los leads propios del evento. El nombre se da siempre;
-- company y linkedin_url solo si la persona escaneada tiene compartir_contacto.
CREATE FUNCTION contactos_de_mis_leads(p_evento_id uuid)
RETURNS TABLE (scanned_user_id uuid, name text, company text, linkedin_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ ... $$;

GRANT EXECUTE ON FUNCTION mi_contacto(), contactos_de_mis_leads(uuid) TO authenticated;
```

### Seed — `supabase/seed.sql` y `database/demoSeedData.ts`

- Las pulseras demo reciben el `evento_id` del evento demo. Sus UID no se repiten dentro del evento.
- Las etiquetas de los estands y las salas reciben también el `evento_id` del evento demo. No hay leads demo.
- `tests/demoSeed.test.mjs` sigue comprobando que el seed remoto y el local coinciden.

### Verificación — `supabase/verificacion/13_pulseras_y_leads.sql` (tablas y RLS)

Una fila por caso, con `ok` que debe salir `true`. Comprueba, entre otros:

- Un miembro no vincula una pulsera a otro usuario ni en un evento del que no es miembro (`42501`).
- No se puede vincular la pulsera de otro miembro del mismo evento, aunque el UID venga con otro formato (`23505`).
- No se puede tener una segunda pulsera activa (`23505`).
- La misma pulsera física sí se puede vincular en otro evento.
- Una pulsera liberada no se reactiva, una pulsera no cambia de UID y no se borra.
- Los miembros y el organizador leen las pulseras del evento; quien no es miembro, no.
- Se rechazan los leads en nombre de otro, con una pulsera que no era del escaneado o leída después de liberarla, de un escaneado que ya no es miembro y de quien no es miembro.
- No se puede guardar el mismo contacto dos veces.
- Nadie lee los leads de otra persona, ni el `STAFF` ni el organizador.
- Los leads no admiten `UPDATE` ni `DELETE`.

Con las RPC pendientes se añadirá una verificación más:

- `finalizar_evento` libera las pulseras.
- Un `ATTENDEE` no lee `company` de otra persona.
- `contactos_de_mis_leads` oculta `company` y `linkedin_url` cuando `compartir_contacto` es `false`.

### Registro NDEF de Your Way — versión `p1`

```text
yourway:p1:<user_id>:<evento_id>
```

- **Tipo de registro.** Es un único registro NDEF de texto (`TNF_WELL_KNOWN`, `RTD_TEXT`, idioma `es`). La app sobrescribe el mensaje NDEF completo.
- **Identificadores.**
  - `user_id` y `evento_id` son UUID v4 en minúsculas.
  - Son identificadores opacos: **no hay nombre, email, empresa, rol ni ningún otro dato personal**.
  - El rol no va en la pulsera porque se lee siempre de la base local.
- **Prefijo.** Se compara sin distinguir mayúsculas.
  - Si la versión no es `p1`, el resultado es «versión no soportada»: el mensaje pide actualizar la app.
  - Si el texto no es válido, el resultado es «no es una pulsera de Your Way».
- **Tamaño.** Unos 95 bytes con la cabecera, así que cabe en una NTAG213 (144 bytes útiles).
- **Bloqueo.** La pulsera no se bloquea, para poder revincularla y reutilizarla.
- **Convivencia con la Spec 02.** El prefijo `yourway:w:<uid>` sigue identificando los puntos fijos. Un registro `p1` nunca se usa como UID: la identidad física de la pulsera es siempre su UID de hardware.

### Dispositivo — migración al final de `MIGRATIONS` (`initializeDatabase.ts`, implementada)

Es la migración 24 del archivo y deja la base en `user_version` 23. Se prueba en `tests/pulserasYLeadsMigracion.test.mjs`.

- **`nfc_tags` se reconstruye.**
  - Nuevas columnas `evento_id`, `created_at`, `updated_at` y `deleted_at`.
  - Sin FK a `users`.
  - El evento de las filas existentes sale del estand, de la sala o del `users.evento_id` del dueño.
  - Índice único `idx_nfc_tags_uid_por_evento` sobre `(COALESCE(evento_id, ''), UID normalizado)` entre las filas activas. El UID se normaliza con `normalizedUidSql` (`database/nfcUidSql.ts`), igual que `normalizeTagUid`.
  - Si ya había duplicados, se conserva el primero y el resto queda con borrado lógico.
  - En local no hay índice de una pulsera por miembro: las filas llegan del servidor, que ya lo garantiza.
- **`leads` se reconstruye.**
  - Nuevas columnas `evento_id`, `tag_uid` y `contacto_nombre`, `contacto_empresa`, `contacto_linkedin_url` y `contacto_actualizado_at`, que quedan a `NULL` hasta la sincronización. Mantiene `sync_status`.
  - Sin FK a `users`.
  - Índice único `idx_leads_contacto_por_evento` entre las filas activas.
  - Los leads antiguos conservan sus filas, con el evento de quien escaneó. Por eso `evento_id` y `tag_uid` admiten `NULL` en local; el servidor rechaza un lead incompleto con `23514`.
- **Lecturas.** `NfcTagRepository.findByUid`, el simulador y la prueba de concepto ignoran las etiquetas con borrado lógico.
- **Seed.** `DEMO_NFC_TAGS` lleva `evento_id`, igual que `seed.sql`.
- **Pendiente para la bajada de `nfc_tags` (US-15.7).** Hay que aplicar primero las filas borradas y después las activas, para que una pulsera liberada y vinculada de nuevo no choque con el índice único.

- **`leads` antiguos.** Los que no tienen evento se borran en la migración: solo existían en el seed demo, que se vuelve a insertar con el formato nuevo.
- **Pulsera propia.** Es la fila `USER_WRISTBAND` activa con `user_id = perfil.id` y `evento_id = perfil.evento.id`.
  - Migración local 25: `sync_status` (`'pending' | 'synced'`, `synced` por defecto) y `rechazo` (`PULSERA_DE_OTRO`, `OTRA_PULSERA_ACTIVA`, `NO_PERMITIDA`). Vincular, revincular y abandonar escriben primero aquí como `pending`.
- **Cursores.** La bajada incremental de los leads usa el cursor `leads:<evento_id>` en `local_sync_state`.

---

## 4. Plan de Implementación

1. **Migración remota y seed.**
   - Crear `0018_pulseras_y_leads.sql` y reflejarla en `schema.sql`.
   - Adaptar `seed.sql` y crear `verificacion/13_pulseras_y_leads.sql`.
   - Aplicarla en el proyecto remoto con el MCP de Supabase.
   - Anotar la fecha en `CLAUDE.md` y en `supabase/README.md`.
   - *Comprobación:* la verificación sale toda `true`. Las consultas `.from('users').select(...)` de la app (`supabaseAuth`, `supabaseMapDataSource`) ya no piden `company` ni `linkedin_url`, y `grep` no encuentra ningún `select('*')` sobre `users`.
2. **Migración local y seed local.**
   - Reconstruir `nfc_tags` y `leads`.
   - Adaptar `demoSeedData.ts` y `NfcTagRepository.findByUid`, que pasa a filtrar por evento activo y por `deleted_at IS NULL`.
   - *Comprobación:* los tests de migración pasan de la versión anterior a la nueva sin perder los puntos fijos. `tests/demoSeed.test.mjs` y `tests/stampScanner.test.mjs` siguen verdes.
3. **Dominio del registro `p1`** (implementado).
   - Crear `src/domain/nfc/pulseraNdef.ts` con `codificarRegistroPulsera` e `interpretarRegistroPulsera`, que devuelve `{ ok, userId, eventoId } | { ok: false, motivo }` (`motivo`: `UNKNOWN_RECORD` o `UNSUPPORTED_VERSION`). `buscarRegistroPulsera` lo busca entre los textos NDEF y cada `NfcTagRead` lo trae en `pulsera`.
   - *Comprobación:* los tests de Node cubren un texto válido, mayúsculas en el prefijo, una versión desconocida, UUID inválidos, texto ajeno y la ausencia de datos personales en el resultado.
4. **Puerto de escritura y adaptadores** (implementado; falta la prueba en dispositivo).
   - `NfcReader.writeWristband(prepare)`, con el flujo en `grabarPulseraEnSesion` (`domain/nfc/escrituraPulsera.ts`) y errores `NfcWriteError` (`UNREADABLE`, `NOT_WRITABLE`, `READ_ONLY`, `NO_SPACE`, `UNKNOWN_RECORD`, `CANCELLED`, `TIMEOUT`, `UNSUPPORTED`, `FAILED`). El estado NDEF se comprueba antes del callback, para no vincular una pulsera que no se puede grabar. Todo ocurre en una sola sesión NFC:
     1. Lee el UID de hardware.
     2. Llama a un callback que devuelve el texto a escribir o un rechazo.
     3. Escribe el registro.
     4. Lo relee para comprobar que se ha escrito.
   - Adaptadores: `NfcManagerReader`, con `ndefHandler.writeNdefMessage` (sesión `Ndef`+`NfcA` en Android y `NfcA`+`Ndef` en iOS); el simulado, que ofrece «Pulsera nueva (simulada)» con un UID aleatorio y guarda lo grabado solo en memoria; y el automático, con la misma regla que `AutoNfcReader`. Para la prueba en dispositivo, la PoC `nfc` (solo `__DEV__`) graba el registro propio sin pasar por la RPC.
   - *Comprobación:* tests de dominio del flujo con un adaptador falso (rechazo antes de escribir, fallo al escribir y verificación incorrecta) y prueba en un dispositivo Android y en un iPhone.
5. **Vinculación y revinculación sin red** (implementado; falta la prueba en dispositivo).
   - `domain/nfc/vincularPulsera.ts`, `domain/nfc/syncPulseras.ts`, `database/PulseraRepository.ts`, `sync/supabasePulserasRemote.ts` y `sync/pulserasSync.ts` (desde `SyncProvider`), `hooks/useMiPulsera.ts`, `MiPulseraScreen` con la ruta `pulsera` y `TarjetaMiPulsera` en `PassportScreen` y en el Resumen del `STAFF`.
   - *Comprobación:* tests de dominio de cada resultado y de la subida (`23505`, `42501`, `23514`, red), test de pantalla y del hook con Jest y prueba en dispositivo con dos cuentas y la misma pulsera.
6. **Liberación** (al abandonar, implementado).
   - Al abandonar, el flujo de abandono marca `deleted_at` en la pulsera propia local (`pending`) y la sincronización lo sube.
   - Al finalizar, el snapshot del mapa trae las pulseras borradas.
   - *Comprobación:* después de abandonar, la pulsera se puede vincular con otra cuenta. La verificación remota del paso 1 lo cubre en el servidor.
7. **Contactos.**
   - Crear `domain/b2b/leadScan.ts` (`processLeadScan`, `describeLeadScan`), `database/LeadRepository.ts`, `hooks/useContactos.ts` y `ContactosScreen` con la pestaña `contactos` en `pestanasPorPerfil`.
   - *Comprobación:* tests de dominio de cada resultado y de la triple respuesta (texto, vibración y anuncio). La lectura y el lead nuevo funcionan en modo avión.
8. **Sincronización.**
   - El snapshot del mapa baja `nfc_tags` del evento y, para quien gestiona el evento, todos sus miembros: `id`, `name` y `email`, más el rol de `evento_miembros`.
   - Crear `domain/b2b/syncLeads.ts` y `sync/supabaseLeadsRemote.ts`.
   - Lanzarlo desde `SyncProvider` (al montar y al recuperar la red) y tras cada lead nuevo.
   - Gestionar la tarjeta de contacto con `mi_contacto` y el `update` de la fila propia.
   - *Comprobación:* tests de dominio de los descartes (`23505`, `42501`, `23514`) y de los reintentos (`23503`, red). Si las columnas o RPC remotas no existen, la sincronización se omite sin romperse.
9. **Puertas.**
   - Cambiar `readWristband` y `describeDoorResult`, que añaden `UNLINKED_WRISTBAND` y `OTHER_EVENT`.
   - *Comprobación:* tests de dominio de cada caso de la US-15.6. La prueba en dispositivo en modo avión, con una pulsera vinculada después de la última sincronización, da «Pulsera no reconocida».
10. **Documentación.**
    - Actualizar `CLAUDE.md` (navegación, sincronización, migración `0018`), los diagramas ER de `README.md` y el estado de la US-02.3 en la Spec 02.
    - *Comprobación:* lint, `tsc --noEmit`, `test:domain` y `npm test` en verde.

---

## 5. Historias de Usuario

### [US-15.1] Vincular mi pulsera desde mi móvil (TASK por asignar)

* **Como** miembro de un evento (`STAFF`, `ATTENDEE`, `VIP` o `EXHIBITOR`)
* **Quiero** acercar mi pulsera a mi propio móvil para vincularla
* **Para** que otras personas puedan leerla en los estands y en las puertas sin que nadie me acredite.

**Criterios de Aceptación (Definition of Done):**

- [x] La ruta `pulsera` (`MiPulseraScreen`) solo existe con una sesión que tiene evento activo (`puedeVincularPulsera`). El `ADMIN` organizador no la ve, porque no es miembro.
- [x] `TarjetaMiPulsera` muestra en el pasaporte y en el Resumen del `STAFF` si la pulsera está vinculada o no («Vincula tu pulsera») y lleva a `pulsera`. `ContactosScreen` también enlazará a `pulsera` (US-15.4).
- [x] Si el móvil no tiene NFC, `MiPulseraScreen` lo avisa («Este móvil no tiene NFC») y desactiva el botón; si está desactivado, ofrece abrir los ajustes (Android).
- [x] Se vincula sin red. Toda la vinculación ocurre en una sola sesión NFC:
  - Se lee el UID de hardware.
  - Se busca en el `nfc_tags` local una etiqueta activa del evento con ese UID.
  - Si no hay ninguna, o es la pulsera propia, se escribe `yourway:p1:<user_id>:<evento_id>` y se relee para comprobarlo.
- [x] Si la etiqueta no da UID de hardware, se rechaza sin escribir nada.
- [x] Si la etiqueta es un punto fijo, no se escribe nada y se muestra «Esta etiqueta ya está en uso en el evento».
- [x] Si es la pulsera de otro miembro, no se escribe nada y se muestra «Esta pulsera ya es de otra persona del evento».
- [x] Con la escritura comprobada, la vinculación se guarda en el `nfc_tags` local con `sync_status = 'pending'` y la pantalla muestra «Pulsera vinculada» con los 4 últimos caracteres del UID y que falta confirmarla con el servidor.
- [x] Si la escritura o la comprobación fallan, no se guarda nada y se muestra el motivo (protegida, sin espacio, no compatible, «No se pudo escribir en la pulsera. Vuelve a acercarla»…). Se puede reintentar.
- [x] La sincronización sube la fila (`INSERT … ON CONFLICT (id) DO NOTHING`). Si el servidor la rechaza (`23505`, `42501`, `23514`), la fila queda borrada con su motivo en `rechazo` y `MiPulseraScreen` lo explica y pide vincular otra.
- [x] Cada resultado se comunica a la vez con texto en pantalla, vibración (`playHaptic`, corta: `success` al vincular) y anuncio al lector de pantalla.
- [x] En Expo Go, en web y en el emulador, el adaptador simulado permite vincular una «Pulsera nueva (simulada)» (solo en `__DEV__`).
- [ ] Prueba en dispositivo con dos cuentas y la misma pulsera.

### [US-15.2] Revincular si pierdo la pulsera (TASK por asignar)

* **Como** miembro con una pulsera vinculada
* **Quiero** vincular otra pulsera si pierdo la mía
* **Para** seguir compartiendo mi contacto y pasando por las puertas, sin que la pulsera perdida sirva a otra persona.

**Criterios de Aceptación (Definition of Done):**

- [x] Con una pulsera ya vinculada, `MiPulseraScreen` ofrece «Vincular otra pulsera». Antes de leer, pide confirmar: «La pulsera anterior dejará de funcionar».
- [x] En el móvil, en una transacción, la fila anterior queda con `deleted_at` (`pending`) y la nueva pasa a ser la pulsera propia (`pending`).
- [x] La sincronización sube primero la liberación y después la nueva, para que nunca choquen en `nfc_tags_pulsera_por_miembro`. Si la liberación no sube, la nueva espera.
- [ ] Tras la siguiente sincronización del `STAFF`, la pulsera anterior da «Pulsera no reconocida» en la puerta, aunque su NDEF siga diciendo el `user_id`.
- [x] Los leads creados con la pulsera anterior antes de revincular se siguen aceptando al subir (`lead_valido` con `scanned_at`; caso «Lead con una pulsera leída antes de liberarla» de `verificacion/13`).

### [US-15.3] Liberar la pulsera al abandonar o finalizar el evento (TASK por asignar)

* **Como** miembro que abandona el evento, o como organizador que lo finaliza
* **Quiero** que la vinculación de la pulsera se libere
* **Para** que esa pulsera se pueda vincular de nuevo en este evento o en otro.

**Criterios de Aceptación (Definition of Done):**

- [x] Tras abandonar (RPC correcta), la app marca `deleted_at` en la pulsera propia local (`pending`) y la sincronización lo sube con un `UPDATE`, que la RLS permite aunque ya no sea miembro. Las guardas llevan a `unirse` sin navegación manual (Spec 09b).
- [x] `finalizar_evento(p_evento_id)` borra lógicamente, en la misma transacción, todas las pulseras activas del evento (migración `0025`).
- [x] Una pulsera liberada se puede vincular con otra cuenta en el mismo evento. Una pulsera vinculada en un evento se puede vincular también en otro, porque la unicidad es por evento (`verificacion/20`).
- [x] El registro NDEF que queda en una pulsera liberada no da acceso ni crea leads válidos: la puerta lo rechaza (`readWristband` exige que el UID sea la pulsera activa del evento en el `nfc_tags` local) y el servidor descarta el lead (`lead_valido`; `verificacion/13` y `verificacion/20`).

### [US-15.4] Guardar el contacto de otra persona leyendo su pulsera (TASK por asignar)

* **Como** miembro de un evento
* **Quiero** acercar mi móvil a la pulsera de otra persona
* **Para** guardar su contacto aunque no haya conexión.

**Criterios de Aceptación (Definition of Done):**

- [x] La pestaña `contactos` (`ContactosScreen`) la ven `STAFF`, `ATTENDEE`, `VIP` y `EXHIBITOR` del evento, y tiene el botón «Lectura networking».
- [x] `processLeadScan` lee la etiqueta e interpreta el registro `p1`, sin usar la red. Resultados:
  - `NEW_CONTACT`
  - `ALREADY_CONTACT`
  - `OWN_WRISTBAND`
  - `OTHER_EVENT`
  - `UNLINKED_WRISTBAND` (sin registro `p1`)
  - `NOT_A_WRISTBAND` (un punto fijo que se resuelve en local)
  - `UNSUPPORTED_VERSION`
  - `CANCELLED`
  - `READ_FAILED`
- [x] Sin UID de hardware no se crea el lead (`READ_FAILED`, `UNREADABLE`), porque el servidor lo necesita para comprobar la pulsera.
- [x] `NEW_CONTACT` guarda en SQLite un lead con `sync_status = 'pending'`, `id` UUID v4, el `evento_id` y el `user_id` del registro, `tag_uid` normalizado y `scanned_at`. Los datos de contacto quedan vacíos.
- [x] Un segundo escaneo de la misma persona en el mismo evento da «Ya tenías este contacto» y no crea otra fila.
- [x] Si el nombre no está en el móvil, el mensaje es «Contacto guardado. Verás sus datos cuando haya conexión: se completarán al sincronizar». Tras un contacto nuevo se lanza la sincronización y la lista se actualiza al terminar.
- [x] Cada resultado se comunica con texto, vibración (`success` en un lead nuevo, `warning` en el resto) y anuncio al lector de pantalla, con el mismo patrón que `describeStampScan` (`describeLeadScan`).
- [x] La persona escaneada no recibe ningún aviso y no ve a quien la escaneó.

### [US-15.5] Ver mis contactos y decidir qué comparto (TASK por asignar)

* **Como** miembro de un evento
* **Quiero** ver el nombre, la empresa y el LinkedIn de las personas cuya pulsera he leído, y decidir si comparto los míos
* **Para** retomar el contacto después del evento sin exponer más datos de los que quiero.

**Criterios de Aceptación (Definition of Done):**

- [x] `ContactosScreen` lista los leads activos del evento, del más reciente al más antiguo, leídos de SQLite (funciona sin conexión; sin contactos muestra un estado vacío):
  - Muestra `contacto_nombre`.
  - Si el nombre aún no ha llegado, muestra «Contacto pendiente de sincronizar».
  - Si la empresa y el LinkedIn llegaron, también los muestra.
- [x] El LinkedIn solo se abre como enlace, fuera de la app, si cumple la validación de `domain/b2b/contacto.ts` (`https://`, dominio `linkedin.com`, ≤ 255 caracteres). Si no la cumple, se muestra como texto.
- [x] `syncLeads` hace, en este orden:
  1. Sube los leads `pending` con `ON CONFLICT (id) DO NOTHING`, sin enviar `updated_at`.
  2. Baja los leads propios del evento de forma incremental, con el cursor `leads:<evento_id>`.
  3. Llama a `contactos_de_mis_leads(evento_id)` y rellena las columnas `contacto_*` de cada lead.
- [x] Gestión de errores al subir un lead:
  - Un `23505` (lead repetido por pareja) se marca `synced`.
  - Un `42501` (RLS: pulsera que no era de esa persona, o el escáner ya no es miembro) o un `23514` (`CHECK`) se marca `synced`, se borra lógicamente en local y se avisa en consola. La lista muestra «Se descartó un contacto que no se pudo verificar».
  - Un `23503` o un error de red deja el lead `pending`.
- [x] ~~`MiPulseraScreen` muestra la tarjeta «Mi contacto»~~ Sustituida por «Mis datos» en `PerfilScreen` (decisión del equipo, Spec 15 sección 6): nombre, apellidos, teléfono e interruptor «Compartir mi contacto». La empresa y el LinkedIn ya no se editan en la app:
  - Nombre, solo lectura.
  - Empresa, como máximo 100 caracteres.
  - LinkedIn, validado.
  - El interruptor «Compartir mi empresa y LinkedIn al leer mi pulsera», activado por defecto.
- [x] «Mis datos» se lee con `mi_perfil()` (0020, en lugar de `mi_contacto()`) y se guarda con el `update` de la propia fila. Necesita red y nunca se encola.
- [x] Con el interruptor desactivado, `contactos_de_mis_leads` devuelve el nombre y deja `company` y `linkedin_url` a `NULL` (0020; también el correo y el teléfono). El cambio se aplica en la siguiente sincronización de quien tiene el lead.
- [x] Un `ATTENDEE` que hace `select('company')` sobre `users` recibe un error de permisos (0025). Lo comprueba `verificacion/20`.

### [US-15.6] Controlar una puerta con la pulsera vinculada (TASK por asignar)

* **Como** `STAFF` en una puerta
* **Quiero** leer la pulsera de una persona y que su permiso se compruebe con la base de datos de mi móvil
* **Para** controlar el acceso sin conexión y sin fiarme de lo que diga la pulsera.

**Criterios de Aceptación (Definition of Done):**

- [x] `readWristband(deps, eventoId)` (`domain/b2b/doorAccess.ts`) sigue estos pasos:
  1. Lee la etiqueta. Si el UID es un punto fijo del evento en local, devuelve `NOT_A_WRISTBAND`.
  2. Sin UID de hardware, devuelve `READ_FAILED` (`UNREADABLE`).
  3. Con registro `p1`: si su `evento_id` no es el evento activo, devuelve `OTHER_EVENT`; si en el `nfc_tags` local ese UID no es la pulsera activa del evento del mismo `user_id`, devuelve `UNKNOWN_WRISTBAND` («Pulsera no reconocida: puede estar sustituida o sin sincronizar»).
  4. Sin registro `p1` (pulseras demo del seed), la persona se resuelve por el UID en el `nfc_tags` local del evento, como antes de esta spec (decisión del 2026-12-07); si no hay pulsera con ese UID, devuelve `UNLINKED_WRISTBAND`.
  5. Lee a la persona con `DoorUserLookupPort.findUserById`. Si no está, `UNKNOWN_WRISTBAND`; si su `users.evento_id` no es el evento (la sincronización lo deja a `NULL` al dejar de ser miembro activo), `NOT_A_MEMBER`.
- [x] El permiso se valida con `validateZoneAccess` y el rol del `users` local (el rol en el evento). La pulsera nunca aporta el rol.
- [x] Una pulsera regrabada con el `user_id` de otra persona se rechaza, porque su UID no está vinculado a ese `user_id`.
- [x] Sin UID de hardware, la lectura se rechaza (`READ_FAILED`, `UNREADABLE`).
- [x] `SalidaPremioScreen` usa el mismo `readWristband` y hereda estas reglas.
- [x] `describeDoorResult` da un texto, un color y un anuncio propios a `UNLINKED_WRISTBAND`, `OTHER_EVENT` y `NOT_A_MEMBER`. El resto de resultados de la US-5.2 no cambia.
- [ ] Todo funciona en modo avión con lo que bajó la última sincronización (US-15.7).

### [US-15.7] Tener en el móvil las pulseras y los miembros del evento (TASK por asignar)

* **Como** `STAFF` o `ADMIN` organizador
* **Quiero** que mi móvil guarde las pulseras vinculadas y los miembros del evento con su rol
* **Para** que la puerta reconozca, sin red, a cualquier persona que se unió y vinculó su pulsera antes de mi última sincronización.

**Criterios de Aceptación (Definition of Done):**

- [x] ~~El snapshot del mapa (`supabaseMapDataSource`) baja `nfc_tags` del evento, paginado.~~ Las baja `syncPulseras` (`bajarPulseras`, cursor `nfc_tags:<evento_id>`), también las pegatinas de los estands (Spec 16). La RLS decide qué llega a cada perfil:
  - Todos los miembros reciben los puntos fijos.
  - Los miembros activos y el organizador reciben todas las pulseras del evento (RLS de la `0018`).
- [x] Las filas borradas se guardan con su `deleted_at`, y las búsquedas las ignoran.
- [x] Para quien cumple `puede_gestionar_evento`, el snapshot baja todos los miembros activos con la RPC `miembros_de_eventos_gestionados()` (0025): `id`, `name`, `email` y su rol de `evento_miembros`. Los guarda en el `users` local con el rol del evento, y quien ya no está en la lista de un evento gestionado queda con `users.evento_id = NULL` (la puerta da `NOT_A_MEMBER`).
- [x] Ninguna bajada pide `company` ni `linkedin_url` a `users`.
- [x] Si la columna `nfc_tags.evento_id` o la RPC no existen en remoto (`42703`, `PGRST205`, `42P01`, `PGRST202`), se omite esa parte sin romper el resto de la sincronización.
- [x] El ATTENDEE que escanea un estand sigue resolviendo los puntos fijos con `resolveTagUid`, ahora filtrado por su evento activo (`NfcTagRepository.findByUidInEvent`, Spec 16).

---

## 6. Decisiones Tomadas y Descartadas

- **Sí:** registro de texto `yourway:p1:<user_id>:<evento_id>`. El lector actual ya decodifica `RTD_TEXT`, sigue el esquema de prefijo de la Spec 02 y la versión va en el prefijo.
- **No:** registro MIME con JSON. Hay que añadir la decodificación de MIME y ocupa más bytes.
- **No:** registro URI `yourway://`. Fuera de la app, el sistema intentaría abrirlo.
- **Sí (2026-12-07, cambia la decisión anterior):** vincular sin red y guardarla pendiente en SQLite, como el resto de la app offline-first. La unicidad la garantiza el servidor al subir (índices de la `0018`): si rechaza la vinculación (`23505`, `42501`, `23514`), la fila local queda borrada con su motivo en `rechazo` y «Mi pulsera» pide vincular otra. El registro que queda grabado en esa pulsera no da acceso ni crea leads válidos, porque la puerta y `lead_valido` lo cruzan con el UID vinculado.
- **No (antes «Sí»):** vincular con red mediante la RPC `vincular_pulsera`. Dejaba sin pulsera a quien no tiene cobertura en el evento.
- **Sí:** en la puerta, cruzar el `user_id` del NDEF con el UID de hardware en el `nfc_tags` local. Una pulsera regrabada o perdida no da acceso.
- **No:** fiarse solo del NDEF. Cualquiera puede regrabar una pulsera NTAG con el `user_id` de otra persona.
- **No:** aceptar sin verificar con un aviso. Pasaría la decisión al `STAFF` sin darle información.
- **Sí:** cualquier miembro escanea, y en un solo sentido. Los datos solo llegan a quien escaneó, por la RPC `contactos_de_mis_leads`, que exige el lead.
- **No:** solo el `EXHIBITOR`. Limita el networking entre asistentes.
- **No:** leads mutuos. La persona escaneada no ha decidido guardar ese contacto.
- **Sí:** los miembros activos y el organizador leen todas las pulseras de su evento. El móvil de cualquier miembro puede tener las pulseras del evento para cruzarlas sin red. Una fila solo une un UID con un `user_id`, sin datos personales.
- **Sí:** la RLS deja vincular directamente la pulsera propia (`INSERT` con `user_id = auth.uid()`) y liberarla (`UPDATE` de `deleted_at`). La app sube primero la liberación y después la nueva; la seguridad no depende de la app.
- **Sí:** un lead exige que el escaneado siga siendo miembro activo cuando se sube. Si abandona antes de la sincronización, el lead se descarta con `42501`.
- **Sí:** comprobar en el servidor (`lead_valido`) que el `tag_uid` del lead era la pulsera de esa persona. Sin esa comprobación, una pulsera regrabada daría los datos de cualquiera.
- **Sí:** vinculación opcional, con un aviso en el pasaporte. Un móvil sin NFC puede seguir sellando estands.
- **No:** vinculación obligatoria con una guarda. Dejaría fuera a quien no tiene NFC.
- **No (antes «Sí»):** interruptor `compartir_contacto`, activado por defecto, en la tarjeta «Mi contacto» de `MiPulseraScreen`. No existe pantalla de perfil y esta es la pantalla donde se decide qué da la pulsera. El nombre se comparte siempre, porque sin él el lead no sirve.
- **Sí (2026-12-07, cambia la anterior):** el interruptor «Compartir mi contacto» va en «Mis datos» de `PerfilScreen` (pantalla de perfil de la 0020), junto con nombre, apellidos y teléfono, y se lee con `mi_perfil()` en lugar de `mi_contacto()`. La empresa y el LinkedIn ya no se editan en la app; solo salen por `contactos_de_mis_leads` si la persona comparte su contacto.
- **Sí:** restringir la RLS de `users`. Se revoca `SELECT` sobre `company` y `linkedin_url`, y las filas solo las ve quien comparte evento. Si no se restringe, la RPC de contactos no protege nada. Aplicado en la `0025` (`comparte_evento_con`): quien comparte evento incluye a los antiguos miembros, porque pueden seguir siendo dueños de un estand del mapa.
- **Sí:** la tarjeta de contacto se edita con red y no se encola. Son datos de la cuenta y `users` no tiene cola de subida.
- **Sí (cambia la anterior):** `nfc_tags` baja con `syncPulseras` (cursor incremental, Spec 15 y 16) y los miembros con el snapshot del mapa, por la RPC `miembros_de_eventos_gestionados()` (0025) y solo para quien gestiona el evento. La RPC evita abrir la RLS de `users` y su lista por evento está completa, así que el móvil retira a quien ya no es miembro.
- **Sí:** `leads` local sin FK a `users`. La persona escaneada no está en el `users` local del asistente.
- **Sí:** sin acreditación en la puerta, de modo que la US-02.3 de la Spec 02 queda sin efecto. Cada miembro vincula su pulsera, y el `STAFF` no necesita escribir pulseras ajenas.
- **No:** bloquear la pulsera con `makeReadOnly`. Impediría revincularla y reutilizarla entre eventos.

---

## 7. Riesgos Identificados

| Riesgo | Mitigación |
| --- | --- |
| En iOS, escribir NDEF en una sesión abierta con `NfcA` (MIFARE) no funciona en algunas etiquetas | Prueba en dispositivo en el paso 4. Si falla, el adaptador iOS abre la sesión solo con `Ndef` y lee el identificador del tag que da `getTag()`. |
| El móvil no sabe que la pulsera ya es de otra persona (no ha bajado `nfc_tags`) y la vincula sin red | Al subir, el servidor la rechaza con `23505`: la fila queda borrada con su motivo y «Mi pulsera» pide vincular otra. El registro grabado no sirve en puertas ni leads. La bajada de `nfc_tags` (US-15.7) reduce el caso. |
| La escritura falla a medias | No se guarda nada hasta comprobar la relectura. Volver a acercar la propia pulsera la regraba (`YA_VINCULADA`) sin crear otra fila. |
| El `STAFF` no ha sincronizado desde que alguien vinculó su pulsera | La puerta muestra «Pulsera no reconocida: puede estar sustituida o sin sincronizar». El snapshot se lanza al recuperar la red. Se recomienda sincronizar al empezar el turno. |
| Un lead se crea con el reloj del móvil cambiado y `lead_valido` lo acepta con una pulsera ya sustituida | Se acepta. Solo da el nombre y la tarjeta que esa persona ya decidió compartir. |
| El evento finaliza antes de que suba un lead (el escáner ya no es miembro) | La RLS lo rechaza con `42501`: se descarta y se avisa. Se acepta, porque los leads se suben en cuanto hay red. |
| Revocar `SELECT` por columnas rompe consultas que piden `*` o `company` sobre `users` | El paso 1 revisa todas las consultas a `users`. La verificación remota prueba el `select` de un `ATTENDEE`. |
| El `CHECK nfc_tags_un_destino` falla con filas antiguas del seed | La migración primero rellena `evento_id`, después borra lógicamente las huérfanas y al final crea el `CHECK`. Si alguna fila activa lo incumple, se corrige en `seed.sql` antes de aplicar la migración. |
| `email` y `name` siguen visibles para los miembros del mismo evento | Fuera de alcance. Se anota para una spec de privacidad. |

## Lo que **no** incluye este spec

- Sellos de los estands: lectura del `STAND_POINT`, retos y XP.
- Acreditación de pulseras en la puerta por el `STAFF` (US-02.3).
- Alta desde la app de puntos NFC de estands y puertas.
- Borrar, editar, anotar o exportar leads, y avisar a la persona escaneada.
- Bloqueo o firma criptográfica del registro NDEF.
- Ocultar `email` y `name` al resto de miembros del evento.

Cada uno de estos puntos, cuando llegue, irá en su propio spec.
