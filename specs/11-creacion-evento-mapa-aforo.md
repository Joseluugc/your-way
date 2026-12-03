# Spec 11: Creación de Evento con Mapa y Aforo

**Tarea:** TASK-33 — Spec 11 - Requisitos de Creación de Evento con Mapa y Aforo
**Owner:** @Rafa
**Rama:** `Rafa`
**Estado:** ✅ Implementada — US-11.1 a US-11.7
**Depende de:** Spec 07 (sincronización de eventos), Spec 08 (autenticación), Spec 09b (eventos, organizador y unión por código/QR) y Spec 03 (mapa y aforo por zona)
**Fecha:** 2026-12-02
**Objetivo:** Ampliar la creación y edición del evento del `ADMIN` con un plano opcional del recinto y un aforo global obligatorio, manteniendo el funcionamiento offline y bloqueando nuevas uniones cuando se alcance la capacidad.

> **Nombres de columnas de coordenadas:** se conserva el esquema vigente de `schema.sql` y la Spec 03: tanto `stands` como `zones` usan `map_x` y `map_y`. No se introducen `pos_x` ni `pos_y`. Las fórmulas de esta spec se aplican a esos valores normalizados `[0, 100]`.

## 1. Descripción Funcional

Al pulsar **Crear nuevo evento** en la pestaña **Resumen**, el `ADMIN` introduce los datos actuales del evento, un aforo global entero positivo y, opcionalmente, una imagen del plano del recinto. El evento y la imagen se guardan primero en el dispositivo para que el evento quede disponible inmediatamente incluso sin conexión.

El plano seleccionado se copia al almacenamiento persistente privado de la aplicación. Al recuperar conexión, la sincronización crea o actualiza el evento en Supabase, carga el archivo en el bucket privado y guarda en el evento la ruta del objeto. La URL firmada para descargar la imagen es temporal y no se guarda como identificador permanente.

La imagen del evento es la base visual del mapa de la Spec 03. Las coordenadas normalizadas de `stands` y `zones` se proyectan sobre el rectángulo real de la imagen, respetando su proporción. Al aplicar zoom o desplazamiento se transforma conjuntamente la imagen y la capa de marcadores.

El aforo global mide el número de membresías activas del evento. Incluye `STAFF`, `ATTENDEE`, `VIP` y `EXHIBITOR`; no incluye al `ADMIN` organizador, que no es miembro de su propio evento según la Spec 09b. Al alcanzar la capacidad, la RPC `unirse_a_evento` rechaza nuevas altas por cualquiera de los códigos o QR.

La foto del mapa puede omitirse; el mapa mantiene el comportamiento de respaldo definido en la Spec 03. El aforo global no puede omitirse ni ser cero, negativo, decimal o superior al límite del tipo entero acordado.

## 2. Alcance

**Incluido:**

- Campo obligatorio de aforo global y selector opcional de foto/plano en creación de evento.
- Validación de tipo, rango, formato MIME y tamaño del plano.
- Persistencia local offline de los campos del evento y del archivo seleccionado.
- Sincronización de `aforo_global` y de la ruta privada del plano en `eventos`.
- Bucket privado de Supabase Storage, ruta de objetos y policies RLS por evento.
- Visualización de la imagen en el mapa y proyección de `stands.map_x/map_y` y `zones.map_x/map_y`.
- Edición posterior del aforo y reemplazo o eliminación del plano por el `ADMIN` organizador.
- Rechazo de nuevas altas al alcanzar o superar `aforo_global`, dentro de la RPC `unirse_a_evento`.
- Tratamiento de eventos existentes y de errores parciales durante la sincronización.

**Fuera de alcance:**

- Definición de contornos poligonales o geometría editable de zonas.
- Recalcular el aforo por `access_logs`: el aforo global de esta spec cuenta miembros activos; la ocupación de cada zona continúa calculándose según la Spec 03.
- Modificar los roles del evento, los códigos o QR, ni la política de un evento activo por `ADMIN`.
- Subida de video, documentos u otros adjuntos al evento.
- Sincronización en segundo plano con la aplicación cerrada.
- Conversión, compresión avanzada o edición gráfica del plano en cliente.

### Requisitos funcionales

| ID | Requisito | Verificación |
| --- | --- | --- |
| RF-11.1 | Crear un evento con `aforo_global` entero positivo obligatorio y plano opcional. | El formulario no guarda si el aforo falta o no es válido; admite guardar sin imagen. |
| RF-11.2 | Guardar localmente el evento y copiar la imagen a `FileSystem.documentDirectory` antes de confirmar el guardado. | Sin red, el evento queda disponible en SQLite y el URI local sigue existiendo tras reiniciar. |
| RF-11.3 | Sincronizar el registro, el binario del plano y la ruta remota sin marcar como sincronizado un archivo pendiente o fallido. | Un fallo de Storage deja la operación pendiente y se reintenta sin duplicar el evento. |
| RF-11.4 | Mantener el plano en un bucket privado, con escritura del `ADMIN` organizador y lectura del organizador o miembros activos. | Pruebas RLS de lectura, alta, sustitución y borrado con perfiles de distintos roles. |
| RF-11.5 | Dibujar el plano respetando `contain` y mantener stands y zonas alineados al aplicar zoom/pan. | Verificación con imágenes de distintas proporciones y viewports. |
| RF-11.6 | Contar membresías con `deleted_at IS NULL`, incluyendo STAFF, y bloquear nuevas uniones si el conteo es mayor o igual al aforo. | Pruebas de RPC para debajo del límite, límite exacto, exceso y solicitudes concurrentes. |
| RF-11.7 | Permitir que solo el `ADMIN` cuyo id coincide con `eventos.organizador_id` edite el aforo o el plano. | Intentos desde UI, cliente SQLite y REST/RLS con otros roles son rechazados. |

### Requisitos no funcionales

| ID | Requisito | Verificación |
| --- | --- | --- |
| RNF-11.1 | El flujo de creación no depende de red y no bloquea la UI esperando la carga remota. | Crear sin conexión y observar estado local pendiente. |
| RNF-11.2 | El plano es privado y se descarga mediante una sesión autenticada; no se almacena una URL firmada como ruta canónica. | El bucket no permite lectura pública y una URL caducada se puede renovar. |
| RNF-11.3 | Se admiten únicamente JPEG, PNG y WebP de hasta 5 MiB (5.242.880 bytes). | Validación en cliente y límites equivalentes en bucket. |
| RNF-11.4 | Las operaciones de unión concurrentes no superan el aforo por una carrera entre conteo e inserción. | La RPC serializa las altas por evento y vuelve a comprobar el límite antes de insertar/reactivar. |
| RNF-11.5 | Coordenadas y transformaciones son independientes del tamaño del dispositivo. | Los puntos en 0 y 100 coinciden con los bordes de la imagen renderizada en modo `contain`. |
| RNF-11.6 | La migración preserva eventos existentes, campos de sincronización y datos offline. | Migración SQLite y SQL remoto aplicados sobre una base anterior con eventos. |

## 3. Modelo de Datos

### SQLite

La migración local se añade al final de `MIGRATIONS` en `initializeDatabase.ts`; no se edita ninguna migración publicada. Se amplía la tabla `eventos` existente, que ya contiene `id`, `titulo`, `fecha_inicio`, `fecha_fin`, `ubicacion`, `descripcion`, `codigo`, `codigo_staff`, `organizador_id`, `finalizado_at`, `updated_at`, `deleted_at` y `sync_status`.

```sql
aforo_global INTEGER NOT NULL DEFAULT 1
  CHECK (aforo_global BETWEEN 1 AND 2147483647),
mapa_path TEXT,                       -- clave del objeto en Supabase Storage; NULL si aún no existe
mapa_local_uri TEXT,                  -- URI privada bajo FileSystem.documentDirectory; solo local
mapa_sync_status TEXT NOT NULL DEFAULT 'none'
  CHECK (mapa_sync_status IN ('none', 'pending', 'synced')),
aforo_configurado INTEGER NOT NULL DEFAULT 0
  CHECK (aforo_configurado IN (0, 1)); -- solo local: 0 mientras se resuelve un evento legado
```

- `aforo_global` es obligatorio para todo evento nuevo. Su rango será `1..2_147_483_647` (entero positivo compatible con PostgreSQL `INTEGER`); el formulario rechazará valores decimales, vacíos, cero, negativos y superiores.
- `mapa_path` contiene la ruta relativa del objeto en `event-maps`, por ejemplo `UUID_EVENTO/UUID_ARCHIVO.webp`. Es `NULL` si el evento no tiene plano subido.
- `mapa_local_uri` contiene la URI persistente local de la imagen. Nunca se envía a Supabase.
- `mapa_sync_status` es `none` si no hay imagen, `pending` si la imagen local aún no se ha subido o debe reemplazarse, y `synced` si el archivo local corresponde al `mapa_path` remoto.
- `aforo_configurado` es una marca interna de migración, no un dato remoto: `0` significa que el valor local es solo un placeholder heredado y no debe subirse; pasa a `1` al recibir la capacidad remota o cuando el `ADMIN` confirma una capacidad válida.
- `sync_status` del evento permanece `pending` mientras queden cambios del evento o del plano sin confirmar en el servidor. Solo pasa a `synced` si la fila remota y el estado de imagen requerido quedaron confirmados.
- `updated_at` local sigue el contrato de la Spec 07. El cliente no envía `updated_at` al hacer upsert; el trigger remoto asigna el valor de servidor.
- `evento_miembros_resumen_local` es una caché SQLite local por evento con el último `miembros_activos` recibido desde la consulta autenticada de miembros activos y su marca temporal. No replica filas ni reemplaza la autoridad de `evento_miembros` en Supabase; permite mostrar el recuento conocido sin conexión.

**Migración de eventos ya existentes:** SQLite no replica las filas de `evento_miembros`, por lo que no puede calcular el aforo legado a partir de ellas. La migración local asigna temporalmente `aforo_global = 1`, `aforo_configurado = 0` y deja `mapa_path`/`mapa_local_uri` en `NULL`. Un evento legado no puede subir ese valor placeholder. Al reconectar, el cliente primero descarga el evento remoto con su capacidad ya backfilleada; si el evento solo existía localmente y no tiene fila remota, el dashboard solicita al `ADMIN` que introduzca y confirme el aforo antes de subirlo. La fila remota se backfillea con `max(1, cantidad de miembros activos)`, que conserva a todos y deja completo al evento si la capacidad iguala el conteo; el `ADMIN` puede aumentarla. Los registros remotos se cuentan con `deleted_at IS NULL`.

SQLite no admite añadir directamente algunas combinaciones de `NOT NULL` y `CHECK` a una tabla poblada. La migración debe reconstruir `eventos` en una transacción, copiar todas las columnas anteriores y conservar sus índices/constraints, o aplicar el patrón equivalente ya usado por `initializeDatabase.ts`; no puede perder eventos, códigos, propietario, estado de sincronización ni cursores necesarios.

### Supabase/PostgreSQL

Nueva migración numerada en `supabase/migrations/`, reflejada en `schema.sql` y documentada en `supabase/README.md`:

```sql
ALTER TABLE eventos
  ADD COLUMN aforo_global INTEGER,
  ADD COLUMN mapa_path TEXT;

-- Backfill de eventos existentes antes de imponer las restricciones.
-- El valor se inicializa al menos en 1 y nunca por debajo de sus miembros activos.
UPDATE eventos e
SET aforo_global = LEAST(
  2147483647::BIGINT,
  GREATEST(
    1::BIGINT,
    (SELECT COUNT(*)
     FROM evento_miembros em
     WHERE em.evento_id = e.id AND em.deleted_at IS NULL)
  )
)::INTEGER
WHERE aforo_global IS NULL;

ALTER TABLE eventos
  ALTER COLUMN aforo_global SET NOT NULL,
  ADD CONSTRAINT eventos_aforo_global_positivo
    CHECK (aforo_global BETWEEN 1 AND 2147483647);
```

- Las columnas actuales y `organizador_id` se conservan; `organizador_id` sigue identificando al `ADMIN` creador, no a una fila de `evento_miembros`.
- `mapa_path` es nullable y almacena una clave de Storage, no una URL pública ni una URL firmada.
- `aforo_global` admite `1..2_147_483_647`.
- Para filas remotas existentes se aplica el backfill antes de `NOT NULL`; SQLite usa `aforo_configurado` para impedir subir el placeholder legado.
- Para nuevas filas no hay default de capacidad: el cliente debe enviar `aforo_global` explícitamente. Las actualizaciones de `aforo_global` y `mapa_path` se autorizan solo al organizador autenticado del evento, que debe seguir teniendo rol global `ADMIN`.
- La migración reemplaza `eventos_update` por una policy con `USING` y `WITH CHECK` que exige `is_admin() AND organizador_id = auth.uid()`. En SQLite, los casos de uso/repositorios exigen también `perfil.rol = 'ADMIN'` y `perfil.id = organizador_id`; ocultar el control en la UI no es la única validación.
- Se conserva el trigger de `updated_at` de eventos. Los upserts no incluyen `updated_at`.
- La tabla `evento_miembros` no se modifica en su clave ni en su contrato: la ocupación global es `COUNT(*)` de sus filas activas para el evento.

### Supabase Storage

- **Bucket:** `event-maps`.
- **Visibilidad:** privado. El cliente guarda únicamente `mapa_path`; para mostrar el archivo obtiene una descarga autenticada o una signed URL de corta duración y la renueva cuando caduque.
- **Ruta:** `{evento_id}/{archivo}`. `evento_id` debe ser UUID del evento. `archivo` usa un UUID aleatorio y extensión coherente con el MIME (`.jpg`, `.png` o `.webp`); no se usa el nombre original del archivo.
- **Formatos permitidos:** `image/jpeg`, `image/png`, `image/webp`.
- **Tamaño máximo:** 5 MiB (5 × 1024 × 1024 = 5.242.880 bytes) por objeto, impuesto tanto por la validación del cliente como por `file_size_limit` y `allowed_mime_types` del bucket.
- **RLS en `storage.objects`:**
  - `SELECT`: usuario autenticado que sea miembro activo del evento (`evento_miembros.evento_id` coincide y `deleted_at IS NULL`) o `ADMIN` organizador del evento.
  - `INSERT`: únicamente si `is_admin()` y el UUID del primer segmento de `name` identifica un evento no finalizado ni borrado cuyo `organizador_id = auth.uid()`.
  - `UPDATE`: la misma condición de organizador ADMIN en `USING` y `WITH CHECK`; impide mover o reemplazar el objeto en la ruta de otro evento o de uno cerrado.
  - `DELETE`: únicamente el `ADMIN` organizador de un evento activo y no borrado indicado por el primer segmento de la ruta.
  - Una ruta mal formada, sin UUID de evento o referida a un evento borrado/inexistente se rechaza. El `STAFF` del evento puede leer, pero no subir, modificar ni eliminar el plano.
- Las funciones de comprobación de miembro/organizador deben ser seguras frente a RLS recursiva y usar `search_path` fijo, siguiendo los helpers `es_miembro`, `es_organizador` e `is_admin()` existentes.

### Contratos de sincronización

**Fila local de negocio:**

```ts
type EventoConMapaYAforo = NuevoEvento & {
  aforo_global: number;
  mapa_path: string | null;
  mapa_local_uri: string | null; // solo SQLite; nunca forma parte del payload remoto
  mapa_sync_status: 'none' | 'pending' | 'synced'; // solo SQLite
  aforo_configurado: 0 | 1; // solo SQLite
};
```

**Payload a `eventos` en Supabase:** `id`, campos de evento existentes, `codigo`, `codigo_staff`, `organizador_id`, `aforo_global`, `mapa_path` y `deleted_at`. No incluye `mapa_local_uri`, `mapa_sync_status`, `aforo_configurado`, `sync_status` ni `updated_at`.

**Lectura remota:** los selects de `eventos` incluyen `aforo_global` y `mapa_path`. Al bajar un evento con `mapa_path`, el cliente descarga el binario solo si no existe una copia local válida o si la ruta cambió; guarda el archivo en `FileSystem.documentDirectory` y persiste `mapa_local_uri`.

**Secuencia de creación/sincronización:**

1. Validar datos y permisos; copiar la imagen elegida desde galería/cámara a una ruta estable en `FileSystem.documentDirectory`. Si la copia falla, no confirmar el evento y comunicar el error.
2. Insertar el evento en SQLite con UUID v4, `organizador_id` del `ADMIN` autenticado, `aforo_global`, `sync_status = 'pending'` y `mapa_sync_status = 'pending'` si hay imagen o `none` si no la hay. El evento queda disponible en el dashboard y en el mapa sin esperar red.
3. Al sincronizar, asegurar sesión según Spec 08 y crear/actualizar primero la fila de `eventos` con los datos del evento y `mapa_path = NULL` para un mapa nuevo. Este primer upsert es necesario porque la policy de Storage comprueba que la fila ya existe y que el `ADMIN` es su organizador.
4. Si hay una imagen pendiente, subir el binario al bucket `event-maps` en `{evento_id}/{uuid}.{ext}`. Reintentar con la misma ruta hace la operación idempotente para ese archivo.
5. Si la subida termina correctamente, guardar el `mapa_path` en Supabase y SQLite. Si se está reemplazando el plano, eliminar el objeto anterior solo después de confirmar el nuevo `mapa_path`; un error al limpiar el objeto anterior se registra para reintento y no invalida el nuevo plano.
6. Marcar `mapa_sync_status = 'synced'` y `sync_status = 'synced'` únicamente si el upsert final remoto y la persistencia local del estado confirmado terminan correctamente. Aplicar la regla de concurrencia de Spec 07: no marcar sincronizada una fila que cambió localmente durante la subida.

**Fallo parcial:** si se crea la fila remota pero falla la subida, el evento remoto permanece válido con `mapa_path = NULL`; localmente el evento y la imagen permanecen `pending`, el plano local sigue visible y se reintenta cuando vuelva la red. No se pierde el evento ni se muestra el nuevo plano como disponible para otros miembros hasta que se haya subido y actualizado la ruta. Si falla el upsert final de `mapa_path`, el binario queda en Storage pero la operación local sigue pendiente y reintenta actualizar la fila; el mismo objeto se reutiliza. Los objetos huérfanos se pueden limpiar más adelante con una tarea de mantenimiento, no borrando de forma automática objetos cuyo estado no se haya verificado.

**Borrado o reemplazo del plano:** al quitar el plano, la UI guarda la intención localmente; con red, el organizador actualiza `mapa_path = NULL` y elimina el objeto anterior. Sin red, la eliminación queda pendiente y el plano previamente sincronizado puede seguir visible en otros dispositivos hasta que reciban el cambio. Al reemplazarlo sin red, la app muestra la imagen local nueva y conserva la ruta anterior hasta completar la sincronización.

### Proyección de coordenadas y gestos

La imagen original tiene dimensiones intrínsecas `(W, H)` y el área disponible para el mapa tiene dimensiones `(Vw, Vh)`. Para `resizeMode = contain`, la escala de encaje y dimensiones renderizadas son:

```text
s  = min(Vw / W, Vh / H)
Wr = s * W
Hr = s * H
ox = (Vw - Wr) / 2
oy = (Vh - Hr) / 2
```

Para una coordenada normalizada `(map_x, map_y)` con cada componente en `[0, 100]`, su punto en el viewport antes del zoom es:

```text
x = ox + (map_x / 100) * Wr
y = oy + (map_y / 100) * Hr
```

Así, `map_x = 0/100` y `map_y = 0/100` se anclan a los bordes izquierdo/derecho y superior/inferior del rectángulo de la imagen renderizada, no a las franjas vacías del contenedor.

El zoom y el pan se aplican como una única transformación a la imagen y a toda la capa de marcadores:

```text
x' = tx + z * x
y' = ty + z * y
```

`z` es la escala de zoom y `(tx, ty)` el desplazamiento. Los gestos no transforman marcadores por separado ni recalculan sus coordenadas normalizadas.

- Si el evento aún no tiene foto, se usa el plano vectorial/respaldo sin imagen de la Spec 03; los marcadores y fichas siguen siendo utilizables.
- Si la imagen existe remotamente pero no está cacheada y no hay conexión, se muestra el respaldo y un estado comprensible; nunca se deja un espacio bloqueante ni se finge que la imagen está disponible.
- Si la imagen local está cacheada, se muestra offline junto con los marcadores y se indica el estado de sincronización cuando haya un reemplazo pendiente.

## 4. Plan de Implementación

1. **Contrato y migraciones.**
   - Añadir migración local al final de `MIGRATIONS`, preservando las filas y columnas existentes de `eventos`.
   - Crear una nueva migración SQL numerada para `aforo_global`, `mapa_path`, el backfill, el `CHECK` y las policies de Storage.
   - Actualizar `schema.sql`, `supabase/README.md`, el seed local/remoto y sus pruebas de igualdad. El evento demo debe tener una capacidad global explícita y válida.
   - Verificar policies en `supabase/verificacion/` para `ADMIN` propietario, `STAFF`, miembro asistente, miembro borrado e usuario ajeno.
2. **Dominio y persistencia.**
   - Ampliar `NuevoEvento`, `Evento`, `RemoteEvento`, consultas locales y adaptador Supabase con `aforo_global` y `mapa_path`.
   - Mantener `mapa_local_uri` y `mapa_sync_status` exclusivamente locales.
   - Añadir validación pura del aforo y del tipo/tamaño de archivo, con errores comprensibles para la UI.
   - Reutilizar la lógica existente de UUID, dueño y sincronización; no añadir otro motor de sync.
3. **Selección y guardado local.**
   - Incorporar selección de imagen al formulario "Crear nuevo evento" y permitir crear sin plano.
   - Copiar el archivo seleccionado a `FileSystem.documentDirectory` y guardar el evento inmediatamente en SQLite.
   - En una edición posterior, comprobar que el perfil sea `ADMIN`, su id coincida con `organizador_id` y el evento no esté finalizado ni borrado.
4. **Sincronización del archivo.**
   - Reutilizar los disparadores de `SyncProvider` y el patrón de sesión de Spec 08.
   - Crear primero la fila remota de evento cuando sea nueva, subir después el binario y actualizar `mapa_path`.
   - Asegurar reintentos idempotentes, preservación de la URI local y estado pending ante fallo de Storage o Supabase.
5. **Mapa.**
   - Cargar dimensiones de imagen, aplicar la fórmula `contain` y posicionar todos los marcadores desde coordenadas normalizadas.
   - Aplicar zoom/pan al contenedor común de imagen y marcadores.
   - Descargar y cachear mapas privados para lectura offline; renovar signed URLs cuando sea necesario.
6. **Aforo global y unión.**
   - Mostrar el límite y el número de miembros actuales en el dashboard del `ADMIN`.
   - Ampliar la RPC `unirse_a_evento` de Spec 09b para contar y comprobar miembros activos de forma atómica antes de insertar/reactivar la membresía.
   - Añadir el resultado de negocio `aforo_completo` con código estable `EVENTO_AFORO_COMPLETO` y su mensaje de UI.
   - Probar llamadas repetidas, reactivación de miembros, capacidad reducida y uniones concurrentes.
7. **Edición y validación.**
   - Permitir al `ADMIN` organizador editar `aforo_global` y cambiar/quitar `mapa_path`; el resto de datos del evento permanece sujeto a sus reglas previas.
   - Ejecutar migraciones sobre una base con datos, pruebas de dominio, integración de sincronización/RLS, typecheck, lint y Jest.
   - Ejecutar una prueba en dispositivo Android development build para selección de imagen, reinicio offline, zoom/pan y descarga autenticada.

## 5. Historias de Usuario

### [US-11.1] Crear evento con aforo global y plano opcional
- **Como** `ADMIN`
- **Quiero** indicar el aforo global y seleccionar una imagen del plano al crear un evento
- **Para** definir cuántas personas admite el recinto y orientar a los miembros

**Criterios de Aceptación (Definition of Done):**
- [x] En Resumen, el formulario "Crear nuevo evento" requiere un aforo entero de `1..2_147_483_647` y permite adjuntar una imagen opcional.
- [x] Los valores vacío, cero, negativo, decimal, no numérico o superior al máximo muestran un mensaje junto al campo y no crean ni modifican el evento.
- [x] Si no se adjunta imagen, el evento se crea y conserva el flujo de respaldo sin foto de la Spec 03.
- [x] Un evento nuevo conserva sus columnas existentes, `organizador_id`, códigos y regla de un evento activo por `ADMIN`.
- [x] El seed del evento demo define un aforo global explícito y coincide entre datos locales y `supabase/seed.sql`.

### [US-11.2] Seleccionar y validar el plano del recinto
- **Como** `ADMIN`
- **Quiero** seleccionar, previsualizar y quitar la foto del plano antes de guardar
- **Para** asegurar que los miembros reciban una imagen válida del recinto

**Criterios de Aceptación (Definition of Done):**
- [x] Solo se aceptan `image/jpeg`, `image/png` e `image/webp`; los demás tipos se rechazan con un mensaje claro.
- [x] La imagen debe tener como máximo 5 MiB (5.242.880 bytes); una imagen más grande no se copia ni se adjunta al evento.
- [x] La selección se copia a `FileSystem.documentDirectory`; el evento no depende de un URI temporal de la galería/cámara.
- [x] Antes de guardar se puede previsualizar y cancelar o quitar la imagen sin dejar archivos/eventos incompletos.
- [x] Las validaciones se vuelven a aplicar en la capa de dominio/persistencia; no dependen solo de la UI.

### [US-11.3] Crear y consultar el evento sin conexión
- **Como** `ADMIN` en un recinto con conectividad limitada
- **Quiero** crear el evento y conservar su imagen en local antes de sincronizar
- **Para** continuar preparando el recinto aunque no haya red

**Criterios de Aceptación (Definition of Done):**
- [x] Sin red, el evento se inserta en SQLite con `sync_status = 'pending'`; el aforo y la URI local se guardan en la misma transacción.
- [x] Si hay plano, `mapa_sync_status = 'pending'` y la imagen se muestra localmente tras guardar y tras reiniciar la app.
- [x] Si falla la copia persistente de la imagen, se informa el error y no se confirma un evento con URI temporal o inválida.
- [x] La falta de red no impide guardar el evento en SQLite ni consultar los datos que esta capa persiste.
- [x] Una vez recuperada la red, el evento y su plano se sincronizan automáticamente sin intervención manual.

**Estado del Bloque 1:** completado. Validación, selector, vista previa, copia persistente, creación offline, presentación local del plano y sincronización de Storage están implementados y cubiertos por pruebas locales.

### [US-11.4] Subir el plano privado y recuperarlo en dispositivos miembros
- **Como** miembro autenticado del evento
- **Quiero** descargar de forma autorizada el plano compartido
- **Para** consultar el mapa en mis dispositivos y conservar una copia offline

**Criterios de Aceptación (Definition of Done):**
- [x] El bucket `event-maps` es privado y limita a 5 MiB (5.242.880 bytes) y a los tres MIME permitidos.
- [x] La subida del binario y la actualización de `eventos.mapa_path` respetan el flujo de sincronización documentado; el estado no se marca sincronizado antes de ambas operaciones.
- [x] Si el evento remoto se crea pero la subida falla, el evento sigue válido, el mapa local no se pierde y los cambios permanecen pendientes para reintento.
- [x] Los miembros autenticados activos y el organizador pueden leer/descargar el objeto de su evento; un usuario ajeno no puede hacerlo.
- [x] Solo el `ADMIN` organizador puede insertar, actualizar o borrar el objeto; `STAFF` y los demás roles reciben denegación.
- [x] El archivo descargado se guarda en almacenamiento persistente para uso offline; las signed URLs se renuevan y no son el identificador almacenado.

**Estado del Bloque 2 (US-11.4):** completado en código y pruebas locales: bucket privado, policies, subida idempotente, actualización posterior de `mapa_path`, reintento con archivo local y descarga persistente mediante signed URLs efímeras. La aplicación de la migración y la verificación RLS contra el proyecto Supabase requieren un entorno remoto disponible.

### [US-11.5] Ver el plano con stands y zonas correctamente anclados
- **Como** miembro del evento
- **Quiero** ver el plano con stands y zonas en sus coordenadas correctas
- **Para** orientarme en recintos y pantallas con distintas proporciones

**Criterios de Aceptación (Definition of Done):**
- [x] La imagen se renderiza con `contain` y se preserva su relación de aspecto original.
- [x] `map_x/map_y = 0` y `100` coinciden con los bordes del rectángulo renderizado de la imagen, sin incluir las franjas vacías del viewport.
- [x] Los marcadores de `stands` y `zones` usan el mismo sistema normalizado `[0, 100]` definido en la Spec 03 y en el esquema vigente.
- [x] Zoom y pan transforman de forma conjunta imagen, stands y zonas; ningún marcador se desplaza respecto del plano.
- [x] Sin imagen local/remota disponible, el mapa usa el respaldo vectorial y conserva selección, fichas y accesibilidad de la Spec 03.

**Estado del Bloque 3 (US-11.5 y US-11.7):** completado en código y pruebas locales. La proyección `contain`, el zoom/pan compartido, el respaldo vectorial y la edición offline-first están cubiertos; queda validar el renderizado y la selección de imágenes en un dispositivo físico.

### [US-11.6] Bloquear uniones al alcanzar el aforo global
- **Como** `ADMIN`
- **Quiero** que los códigos y QR de mi evento dejen de admitir miembros al llenarse
- **Para** evitar que el número de miembros supere la capacidad del recinto

**Criterios de Aceptación (Definition of Done):**
- [x] El conteo es `COUNT(*)` de `evento_miembros` del evento con `deleted_at IS NULL`; incluye `STAFF`, `ATTENDEE`, `VIP` y `EXHIBITOR`.
- [x] El `ADMIN` organizador no se cuenta porque no pertenece a `evento_miembros`; esta regla coincide con la Spec 09b.
- [x] Si el conteo es menor que `aforo_global`, un usuario elegible puede unirse mediante cualquiera de los códigos/QR.
- [x] Si el conteo es igual o mayor que `aforo_global`, `unirse_a_evento` responde `aforo_completo` y `EVENTO_AFORO_COMPLETO`; la app muestra "Este evento ha alcanzado su aforo máximo y no admite nuevas incorporaciones".
- [x] Una llamada `ya_miembro` no cambia su rol ni falla solo porque el evento se haya llenado después de su unión.
- [x] Un miembro con baja lógica que intenta reingresar vuelve a contar como nueva alta y la reactivación se rechaza cuando el evento está completo.
- [x] La RPC bloquea carreras: dos altas simultáneas no pueden dejar el total por encima del límite.
- [x] Resumen del ADMIN muestra `miembros_activos / aforo_global` con el último recuento guardado en SQLite sin conexión, y actualiza la caché después de cargar miembros o completar sincronización.

**Estado del Bloque 2 (US-11.6):** implementados el bloqueo de la fila con `FOR UPDATE`, el conteo transaccional de miembros activos y el resultado `EVENTO_AFORO_COMPLETO`. Código y QR comparten el mensaje contractual; las reglas de miembro existente, STAFF y reingreso se cubren en `verificacion/04_storage_aforo_global.sql`. Su ejecución real requiere la migración `0008_event_maps_capacity.sql` aplicada en Supabase.

### [US-11.7] Editar aforo y plano después de crear
- **Como** `ADMIN` organizador
- **Quiero** actualizar el aforo o reemplazar/quitar el plano de mi evento
- **Para** corregir cambios del recinto sin recrear el evento

**Criterios de Aceptación (Definition of Done):**
- [x] Solo el usuario con rol global `ADMIN` y `id = eventos.organizador_id` puede cambiar `aforo_global` o el plano, tanto en UI como en persistencia y Supabase RLS.
- [x] `STAFF`, `ATTENDEE`, `VIP`, `EXHIBITOR`, otros `ADMIN` y usuarios sin sesión no pueden cambiar esos campos.
- [x] Los cambios se guardan primero en SQLite y quedan pendientes offline; el valor remoto anterior se conserva hasta que la nueva sincronización se confirme.
- [x] Al reemplazar imagen, la app sube primero el nuevo objeto, actualiza `mapa_path` y después intenta borrar el objeto antiguo.
- [x] Al bajar el aforo por debajo del número de miembros activos no se expulsa ni elimina a nadie; el evento queda cerrado a nuevas uniones mientras `miembros_activos >= aforo_global`.
- [x] Un evento finalizado o borrado es de solo lectura para esta edición. Un evento activo no se puede recrear si ya existe otro activo del mismo `ADMIN`.

## 6. Decisiones Tomadas y Descartadas

- **Sí:** `aforo_global` obligatorio, entero positivo y sin valor por defecto para eventos nuevos. Una capacidad desconocida no debe permitir altas sin límite.
- **No:** reutilizar `zones.max_capacity` o sumar capacidades de zona para obtener el aforo del recinto. Las zonas pueden solaparse o no cubrir áreas comunes; el límite global es un dato explícito del evento.
- **Sí:** plano opcional. Crear o consultar un evento sin archivo debe seguir funcionando y usa el plano de respaldo de la Spec 03.
- **Sí:** `mapa_path` como clave privada de Storage y `mapa_local_uri` como dato exclusivo de SQLite. Una URL firmada caduca y no es una identidad estable del objeto.
- **Sí:** el nombre remoto incluye UUID de evento y UUID de archivo. No expone nombres originales ni permite escapar del directorio del evento.
- **Sí:** bucket privado. El plano solo es visible a usuarios autenticados relacionados con el evento; no se habilita descarga pública.
- **Sí:** el `ADMIN` organizador puede leer su propio mapa además de los miembros activos. `STAFF` solo tiene lectura.
- **Sí:** el aforo global cuenta todas las filas activas de `evento_miembros`, incluido STAFF. Representa las plazas de membresía del recinto y evita que las altas por `codigo_staff` evadan el límite.
- **No:** contar al `ADMIN` organizador dentro del aforo. La Spec 09b establece que no es miembro y no tiene fila activa en `evento_miembros`; por tanto, el conteo contractual no lo incluye.
- **Sí:** bloquear la unión con conteo `>= aforo_global`, no solo `=`, para mantener el cierre si una reducción deja el evento por encima del límite.
- **Sí:** comprobar y reservar la capacidad dentro de la misma RPC/transacción, serializando las altas del mismo evento para evitar carreras.
- **Sí:** devolver un resultado explícito de negocio `aforo_completo` con código `EVENTO_AFORO_COMPLETO`; no depender de interpretar texto libre de una excepción SQL.
- **Sí:** comprobar `ya_miembro` antes de rechazar por aforo. Una operación idempotente no debe cambiar la experiencia de un miembro existente ni alterar su rol.
- **Sí:** conservar en SQLite un snapshot del recuento activo recibido del servidor para el indicador offline del dashboard; el snapshot no permite crear uniones ni sustituye la consulta/RLS remota.
- **Sí:** al bajar el límite por debajo del total, conservar todas las membresías existentes y rechazar nuevas incorporaciones hasta que el número activo sea menor que el límite o el `ADMIN` amplíe la capacidad.
- **Sí:** al sincronizar una creación, crear primero el registro remoto mínimo y después subir el plano. La policy RLS de Storage necesita verificar que el evento existe y que el usuario es su organizador; subir primero impediría autorizar el objeto sin debilitar RLS.
- **Sí:** la fila del evento puede quedar creada en Supabase sin imagen si Storage falla. La app conserva el archivo y el estado pendiente para reintento; no revierte ni pierde el evento.
- **Sí:** reemplazar con un objeto nuevo y borrar el antiguo solo después de actualizar el puntero remoto. Evita que una falla durante el reemplazo deje el evento apuntando a una imagen inexistente.
- **Sí:** se mantiene `map_x/map_y` para stands y zonas, conforme a `schema.sql` y Spec 03. No se introducen `pos_x/pos_y`.
- **No:** estirar la imagen para llenar el contenedor. `contain` preserva la relación de aspecto y la fórmula de proyección evita desplazamientos en distintos dispositivos.
- **Sí:** el zoom/pan se aplica a una única capa transformada que contiene imagen y marcadores.
- **Sí:** la modificación local se protege en los casos de uso/repositorio con rol e id de organizador; SQLite no reemplaza la autorización real, que siempre la valida RLS en Supabase.

## 7. Casos Borde y Riesgos Identificados

| Caso o riesgo | Comportamiento requerido / mitigación |
| --- | --- |
| Aforo vacío, cero, negativo, decimal o fuera de rango | Rechazar antes de persistir y mostrar el mensaje: "Introduce un aforo entero entre 1 y 2.147.483.647". Revalidar en dominio y base de datos. |
| Tipo de imagen no permitido, tamaño superior a 5 MiB o MIME que no coincide con extensión | Rechazar en cliente; el bucket aplica los mismos límites. No crear un evento con una URI no válida. |
| Cancelación del selector o permisos de galería/cámara denegados | Cancelar solo la selección; el usuario puede guardar sin plano. Explicar el permiso sin impedir crear el evento. |
| Se cierra la app durante la copia de imagen | Escribir primero en un archivo temporal y renombrar al completar. No registrar en SQLite una ruta parcial. Limpiar temporales huérfanos de forma acotada. |
| No hay red al crear | Guardar el evento y el archivo en local con estado pendiente. No solicitar signed URL ni intentar subir en bucle mientras siga offline. |
| Fila remota creada, subida de imagen fallida | Mantener el evento remoto con `mapa_path = NULL`; conservar el archivo y ambos estados pendientes localmente; reintentar idempotentemente. |
| Binario subido, actualización de `mapa_path` fallida | No marcar sincronizado. Reintentar actualizar la fila al recuperar red y reutilizar el objeto de ruta estable. |
| El dispositivo cambia el evento mientras se está sincronizando | Aplicar control de versión local de Spec 07; no marcar `synced` una revisión local más nueva que la subida. |
| Miembros actuales superan el nuevo aforo | No eliminar ni suspender miembros. Rechazar nuevas altas mientras `COUNT(activos) >= aforo_global`; permitir ampliar aforo. |
| Dos personas se unen justo cuando queda una plaza | Bloquear/serializar por evento dentro de la RPC, contar y crear/reactivar en una sola transacción. Una llamada recibe `aforo_completo`. |
| Miembro activo vuelve a escanear un QR con otro rol | Mantener comportamiento Spec 09b: devolver `ya_miembro` sin cambiar rol; no crear otro cupo ni reasignar rol por QR. |
| Miembro abandonó y pretende volver | Su fila con `deleted_at` no se cuenta; reactivar requiere comprobar de nuevo que haya capacidad y conserva la regla de rol derivada del código. |
| `ADMIN` propietario no es miembro | Permitirle leer su objeto mediante policy de organizador; excluirlo del recuento contractual de `evento_miembros`. |
| Usuario no relacionado intenta leer o escribir Storage | Denegar por RLS incluso si conoce el UUID o ruta del archivo. No usar bucket público ni URLs permanentes públicas. |
| La signed URL caduca mientras el mapa está abierto | Renovarla con sesión válida. Si no hay red, usar el archivo persistente local; si no existe, mostrar el respaldo de la Spec 03. |
| OS elimina o la app pierde la copia local | Detectar URI inexistente, limpiar el valor inválido y volver a descargar con sesión/red; offline mostrar el mapa de respaldo y conservar `mapa_path`. |
| Evento antiguo sin aforo o plano | Migrar el aforo a `max(1, miembros activos)`; dejar `mapa_path` y URI local en `NULL`. Informar al organizador si el evento queda completo para que revise su capacidad. |
| Borrado del objeto antiguo falla después de reemplazar | El evento sigue apuntando al nuevo plano. Registrar el error y reintentar limpieza; no borrar el nuevo objeto ni revertir el puntero válido. |
| Evento finalizado o borrado recibe intento de edición | Rechazar en UI/caso de uso y en el servidor; conservar la política de cierre de Spec 09b. |
| Cambio de esquema remoto antes de actualizar la app | La migración se aplica antes de liberar cliente que envía `aforo_global`; mantener compatibilidad de lectura con mapas nulos durante despliegue. |

## Lo que **no** incluye este spec

- Cambios a los roles globales o por evento, códigos, QR, flujo de login y reglas de navegación definidos en Specs 08 y 09b.
- Aforo por zona, semáforo de ocupación y registro de entradas/salidas, que siguen el contrato de la Spec 03.
- Edición geométrica de zonas o coordenadas del plano como parte del formulario de evento.
- Acceso público al bucket, compartir mapas fuera del evento y URLs permanentes.
- Limpieza masiva programada de objetos huérfanos, compresión o generación de miniaturas.

Cada uno de estos puntos, si se necesita, se especificará en su tarea correspondiente.
