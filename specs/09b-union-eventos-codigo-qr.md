# Spec 09b: Unión a Eventos por Código y QR, Roles por Evento

**Owner:** @joseluu.gc
**Rama:** `Joselu`
**Issue:** TASK-29 (#45) · Prioridad Alta · 2 puntos
**Estado:** 📝 Implementado
**Depende de:** Spec 08 (login, `eventos.codigo`, `evento_miembros`, navegación por rol) y Spec 07 (sincronización de `eventos`)
**Desbloquea:** TASK-30 (#46, código y QR del organizador), TASK-31 (#47, unirse con código), TASK-32 (#48, unirse escaneando el QR)
**Fecha:** 2026-11-30
**Objetivo:** Que un administrador cree un único evento activo con un QR para staff y otro para asistentes, y que cada usuario se una a él con el rol del QR que escanea, pueda abandonarlo y vea solo las pantallas de su rol en ese evento.

## 1. Descripción Funcional

Un evento es el recinto físico completo: sus stands y, desde la Spec 12, sus salas. La gente se une en persona, con el QR o el código que muestra el administrador.

**Roles.** El rol deja de ser global (Spec 08) y pasa a depender del evento:

- `users.role` (global) es `ADMIN` o `USER`. Solo un `ADMIN` crea eventos. Quien se registra es `USER`.
- `evento_miembros.rol` (por evento) es `STAFF`, `ATTENDEE`, `VIP` o `EXHIBITOR`.

Esto sustituye la decisión de la Spec 08 "STAFF es el rol de organizador": ahora el organizador es `ADMIN` y `STAFF` es quien trabaja en un evento concreto.

**Evento del administrador.**

- Un `ADMIN` tiene como máximo un evento activo. Para crear otro debe finalizar el actual.
- Finalizar es un botón con confirmación "Sí, estoy seguro". A partir de ese momento los códigos dejan de servir y todos los miembros salen del evento.
- Cada evento tiene dos códigos de 6 caracteres: `codigo` (asistentes) y `codigo_staff` (staff). Los genera el móvil al crear el evento, también sin conexión.
- El dashboard muestra los dos QR, la lista de miembros y un selector para cambiar el rol de cada uno (así se asignan `VIP` y `EXHIBITOR`).

**Unirse.**

- Un `USER` pertenece como máximo a un evento a la vez.
- Escribe un código o escanea un QR. El código determina el rol: `codigo` → `ATTENDEE`, `codigo_staff` → `STAFF`.
- La unión la hace la función RPC `unirse_a_evento`. Requiere sesión y red; sin conexión, la app lo dice y no encola nada.
- La RPC serializa las altas por evento y rechaza altas nuevas cuando `aforo_global` está completo (Spec 11). Un miembro activo conserva su rol y puede consultar su estado aunque el evento se haya llenado.
- Un usuario sin evento solo ve la pantalla "Unirse a un evento".

**Abandonar.** Cualquier miembro puede abandonar su evento (por ejemplo, si entró con el QR equivocado). Se pide confirmación con "Sí, estoy seguro". Requiere red.

**Visibilidad.** Cada usuario solo ve su evento y sus stands. El `ADMIN` solo ve los eventos que ha creado.

**Pestañas según el perfil:**

| Perfil | Pestañas |
| --- | --- |
| `ADMIN` | Resumen (crear y finalizar evento, QR, miembros), Mapa, Puertas |
| `STAFF` del evento | Resumen (solo lectura), Mapa, Puertas |
| `ATTENDEE`, `VIP`, `EXHIBITOR` del evento | Pasaporte, Escáner, Mapa |
| `USER` sin evento | Solo la pantalla "Unirse a un evento" |

## 2. Alcance

**Incluido:**

- Roles globales `ADMIN` y `USER`, rol por evento en `evento_miembros.rol` y migración de los datos actuales.
- Columnas `codigo_staff`, `organizador_id` y `finalizado_at` en `eventos`, en Supabase y SQLite.
- Generación offline de los dos códigos y sincronización de las columnas nuevas.
- Un evento activo por `ADMIN`: comprobación local y en Supabase.
- Funciones RPC `unirse_a_evento`, `abandonar_evento` y `finalizar_evento`.
- Límite de `aforo_global` en `unirse_a_evento`, incluyendo el conteo de todos los miembros activos (Spec 11).
- RLS de `eventos`, `stands` y `evento_miembros` por organizador y pertenencia.
- Dashboard del `ADMIN`: dos QR, finalizar evento y lista de miembros con cambio de rol.
- Pantalla de unión con código y escáner de QR (`expo-camera`).
- Abandonar el evento con confirmación.
- Perfil activo con el evento y el rol en el evento, guardado en el dispositivo.
- Pestañas según el rol en el evento.
- Tres cuentas demo nuevas sin evento (un `ADMIN` y dos `USER`) con acceso rápido en `__DEV__`.

**Fuera de alcance (specs futuros):**

- Foto del mapa y aforo global del evento (definidos en Spec 11); su enforcement en la RPC se implementa en la migración `0008_event_maps_capacity.sql`.
- RLS por pertenencia del resto de tablas (`zones`, `nfc_tags`, `stamps`, `ratings`, `leads`, `access_logs` y gamificación).
- Pertenecer a varios eventos a la vez y selector de evento activo.
- Regenerar o caducar códigos, reabrir un evento finalizado.
- Deep links: abrir la app desde la cámara del sistema con `your-way://unirse`.
- Pantalla para convertir un `USER` en `ADMIN` (se hace desde el panel de Supabase).
- Sincronización completa de `evento_miembros` a SQLite.

## 3. Modelo de Datos

**Códigos del evento:**

- 6 caracteres del alfabeto `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (31 símbolos, sin `0`, `O`, `1`, `I` ni `L`). 31⁶ ≈ 887 millones de combinaciones.
- Generación sin sesgo: bytes aleatorios seguros, descartando los valores ≥ 248 (8 × 31).
- Entrada del usuario: se quitan espacios y guiones y se pasa a mayúsculas. Es válida si cumple `^[A-Z0-9]{6}$`, de modo que sigue valiendo `YWDEMO`.
- `codigo` y `codigo_staff` comparten espacio de unicidad: un mismo texto no puede ser el código de asistentes de un evento y el de staff de otro.
- Los códigos no cambian una vez creados.

**Contenido de los QR** (igual para los dos; el rol lo determina el código, nunca un parámetro):

```text
your-way://unirse?codigo=XXXXXX
```

**Supabase (`supabase/migrations/0005_eventos_roles_union.sql`, reflejado en `schema.sql`):**

```sql
CREATE TYPE rol_global AS ENUM ('ADMIN', 'USER');
-- users.role pasa de user_role a rol_global: STAFF → ADMIN, el resto → USER. DEFAULT 'USER'.
-- user_role ('ATTENDEE','VIP','STAFF','EXHIBITOR') se mantiene para zones.required_role
-- y evento_miembros.rol.

ALTER TABLE eventos
  ADD COLUMN codigo_staff   VARCHAR(12) UNIQUE,
  ADD COLUMN organizador_id UUID REFERENCES users(id),
  ADD COLUMN finalizado_at  TIMESTAMPTZ;           -- NULL = activo
CREATE UNIQUE INDEX eventos_un_activo_por_admin ON eventos (organizador_id)
  WHERE finalizado_at IS NULL AND deleted_at IS NULL;

ALTER TABLE evento_miembros ADD COLUMN rol user_role NOT NULL DEFAULT 'ATTENDEE';
CREATE UNIQUE INDEX evento_miembros_un_evento_por_usuario ON evento_miembros (user_id)
  WHERE deleted_at IS NULL;                         -- un evento a la vez

-- Datos actuales: el evento demo recibe organizador_id = Elena y codigo_staff = 'YWSTAF'.
-- Cada fila de evento_miembros recibe el rol global que tenía su usuario. La fila de Elena,
-- ahora ADMIN, se marca con deleted_at.
```

Funciones (todas `SECURITY DEFINER`, `search_path = public`; `EXECUTE` solo para `authenticated`):

- `is_admin()`: sustituye a `is_staff()` en `proteger_role` y en la policy `users_update`. `is_staff()` se elimina.
- `es_organizador(p_evento_id)` y `es_miembro(p_evento_id)`: helpers para la RLS.
- `unirse_a_evento(p_codigo text) RETURNS jsonb`:
  - Normaliza el código y busca un evento con `deleted_at IS NULL` cuyo `codigo` o `codigo_staff` coincida.
  - Bloquea la fila del evento con `SELECT ... FOR UPDATE` antes de comprobar el aforo, de modo que las altas simultáneas no superen la capacidad.
  - Calcula `COUNT(*)` de `evento_miembros` con `deleted_at IS NULL`, incluyendo `STAFF`, `ATTENDEE`, `VIP` y `EXHIBITOR`; no cuenta al `ADMIN` organizador, que no tiene fila de miembro.
  - Resultados, en este orden:
    - `es_admin`: el usuario es `ADMIN`.
    - `no_existe`: no hay evento con ese código.
    - `finalizado`: el evento tiene `finalizado_at`.
    - `ya_miembro`: ya es miembro de ese evento; su rol no cambia.
    - `aforo_completo`: no es miembro activo y el conteo actual es igual o mayor que `aforo_global`; añade `codigo = 'EVENTO_AFORO_COMPLETO'`.
    - `en_otro_evento`: ya es miembro activo de otro evento.
    - `unido`: inserta la fila, o la reactiva poniendo `deleted_at = NULL`, con el rol del código.
  - Con `ya_miembro` y `unido` devuelve `evento_id`, `titulo` y `rol`. `aforo_completo` devuelve el código de negocio anterior.
  - El cliente muestra para ese código: "Este evento ha alcanzado su aforo máximo y no admite nuevas incorporaciones".
  - Al reducir `aforo_global` por debajo de miembros ya unidos, no expulsa a nadie; mantiene el bloqueo hasta que el conteo vuelva a quedar bajo el límite.
- `abandonar_evento() RETURNS void`: pone `deleted_at = now()` en la fila activa del usuario.
- `finalizar_evento(p_evento_id uuid) RETURNS void`:
  - Solo la puede ejecutar el organizador.
  - Pone `finalizado_at = now()` en el evento y `deleted_at = now()` en todas sus filas activas de `evento_miembros`.
  - Todo ocurre en la misma transacción.

Policies (sustituyen a las de `eventos` de `0001`, a la SELECT de `stands` de `0003` y a las de `evento_miembros` de `0004`):

- `eventos`:
  - SELECT si `organizador_id = auth.uid() OR es_miembro(id)`.
  - INSERT si `is_admin() AND organizador_id = auth.uid()`.
  - UPDATE si `is_admin() AND organizador_id = auth.uid()`.
- `stands`: SELECT si `evento_id IS NOT NULL AND (es_organizador(evento_id) OR es_miembro(evento_id))`. INSERT y UPDATE no cambian.
- `evento_miembros`:
  - SELECT de las filas propias, o si `es_organizador(evento_id)` o `es_miembro(evento_id)`.
  - Sin INSERT desde el cliente (solo vía RPC).
  - UPDATE solo si `es_organizador(evento_id)` (cambio de rol).

`handle_new_user()` inserta `role = 'USER'`.

**Seed:**

- `supabase/seed.sql`:
  - Elena (`…0008`) pasa a `ADMIN` y es la organizadora de `YWDEMO`, con `codigo_staff = 'YWSTAF'`.
  - Los otros nueve usuarios pasan a `USER` y son miembros de `YWDEMO` con su rol anterior como `rol`: Diego `STAFF`; Ana, Luis, Lucía, Pablo y Sara `ATTENDEE`; María y Javier `VIP`; Carlos `EXHIBITOR`.
  - Se añaden tres usuarios sin evento: Irene Vargas (`…0011`, `ADMIN`), Hugo Prieto (`…0012`, `USER`) y Nora Sánchez (`…0013`, `USER`).
- `supabase/seed_auth.sql`: añade las cuentas de Irene, Hugo y Nora con la contraseña demo.

**SQLite (migración nueva al final de `MIGRATIONS`):**

```sql
ALTER TABLE eventos ADD COLUMN codigo TEXT;
ALTER TABLE eventos ADD COLUMN codigo_staff TEXT;
ALTER TABLE eventos ADD COLUMN organizador_id TEXT;
ALTER TABLE eventos ADD COLUMN finalizado_at TEXT;
-- Se borra el cursor de `eventos` en local_sync_state para volver a bajar todos los eventos
-- con las columnas nuevas.
```

- `users.role` en SQLite **no cambia**. Pasa a guardar el rol del usuario en el evento, que es lo que usan el mapa, el dashboard y `accessValidator`.
- Las cuentas `ADMIN` no se guardan en el `users` local.
- `demoSeedData.ts` quita a Elena de `DEMO_USERS`. `tests/demoSeed.test.mjs` compara cada rol local con el `rol` de `evento_miembros` en `seed.sql`.

**Dispositivo (`yourway:perfil`):**

```ts
type RolGlobal = 'ADMIN' | 'USER';
type RolEvento = 'STAFF' | 'ATTENDEE' | 'VIP' | 'EXHIBITOR';

type PerfilActivo = {
  id: string;
  nombre: string;
  email: string;
  rol: RolGlobal;
  evento: { id: string; titulo: string; rol: RolEvento } | null;  // null en ADMIN y en USER sin evento
};
```

**Dominio (`src/domain/eventos/`, sin React Native ni Expo):**

```ts
type ResultadoUnion =
  | { resultado: 'unido' | 'ya_miembro'; eventoId: string; titulo: string; rol: RolEvento }
  | { resultado: 'aforo_completo'; codigo: 'EVENTO_AFORO_COMPLETO' }
  | { resultado: 'no_existe' | 'finalizado' | 'en_otro_evento' | 'es_admin' };

interface MembresiaRemotePort {
  unirse(codigo: string): Promise<ResultadoUnion>;
  abandonar(): Promise<void>;
  finalizarEvento(eventoId: string): Promise<void>;
  listarMiembros(eventoId: string): Promise<{ userId: string; nombre: string; rol: RolEvento }[]>;
  cambiarRol(eventoId: string, userId: string, rol: RolEvento): Promise<void>;
}
```

## 4. Plan de Implementación

1. **SQL remoto.**
   - Crear `supabase/migrations/0005_eventos_roles_union.sql` y actualizar `schema.sql`, `seed.sql`, `seed_auth.sql`, `supabase/README.md`, `supabase/verificacion/` y el diagrama ER de `README.md`.
   - Comprobación por REST:
     - Hugo llama a `unirse_a_evento('ywstaf')` y recibe `unido` con rol `STAFF`.
     - Repetirlo devuelve `ya_miembro`.
     - Nora no ve `YWDEMO` antes de unirse.
2. **Dominio de roles y códigos.**
   - `src/domain/auth/`:
     - Añadir `RolGlobal` y `RolEvento`, y el campo `evento` en `PerfilActivo`.
     - Cambiar `pestanasPorRol` por `pestanasPorPerfil(perfil)`, según la tabla del apartado 1.
   - `src/domain/eventos/codigoEvento.ts`:
     - `generarCodigoEvento(bytesAleatorios)`.
     - `normalizarCodigo` y `esCodigoValido`.
     - `crearContenidoQr` y `leerContenidoQr`.
   - `src/domain/eventos/eventoActivo.ts`: `puedeCrearEvento(eventosDelAdmin)`.
   - `src/domain/eventos/membresia.ts`: `ResultadoUnion`, `MembresiaRemotePort` y el mensaje de cada resultado.
   - Tests en `tests/auth.test.mjs`, `tests/codigoEvento.test.mjs` y `tests/membresia.test.mjs`.
3. **Perfil con evento.**
   - `supabaseAuth.leerPerfil` lee `users.role` y la fila activa de `evento_miembros` con el título del evento.
   - `AuthProvider` guarda el perfil y expone `actualizarEvento(evento | null)`.
   - Las pestañas de `(tabs)/_layout.tsx` usan `pestanasPorPerfil`.
   - Un `USER` sin evento va a `/unirse` (`Stack.Protected` en `src/app/_layout.tsx`).
   - Cuentas demo de Irene, Hugo y Nora en `LoginScreen` (`__DEV__`). La etiqueta de Elena pasa a "ADMIN".
4. **Crear el evento con dos códigos (TASK-30).**
   - Migración local.
   - `NuevoEvento`, `insertEvent` y `eventosSync` incluyen `codigo`, `codigo_staff`, `organizador_id` y `finalizado_at`. `finalizado_at` solo se baja; lo cambia la RPC.
   - `CreateEventScreen` comprueba `puedeCrearEvento`. Si ya hay un evento activo, muestra "Finaliza tu evento actual antes de crear otro".
   - Los códigos se generan con `expo-crypto` (`npx expo install expo-crypto`, API verificada en la documentación de Expo 58).
   - Si el upsert falla con `23505`:
     - Por un código: se asigna uno nuevo a esa fila, que sigue `pending`.
     - Por `eventos_un_activo_por_admin`: la fila sigue `pending` y el dashboard avisa "Ya tienes un evento activo en el servidor".
5. **Dashboard del ADMIN (TASK-30).**
   - `npx expo install react-native-qrcode-svg`.
   - `src/components/CodigoEventoQr.tsx` muestra un QR con su título ("QR para asistentes", "QR para staff") y el código debajo.
   - `OrganizerDashboardScreen`:
     - Muestra los dos QR del evento activo.
     - Botón "Finalizar evento".
     - Lista de miembros con un selector de rol, que carga con red; sin red muestra "Necesitas conexión para gestionar miembros".
   - El `STAFF` ve el Resumen sin QR, sin miembros y sin finalizar.
6. **Unión con código (TASK-31).**
   - `src/sync/supabaseMembresia.ts` implementa `MembresiaRemotePort` con `supabase.rpc(...)` y consultas a `evento_miembros`.
   - `src/hooks/useMembresia.ts`:
     - Valida el formato, comprueba la red con `expo-network` y la sesión con `ensureSession()`, y llama al puerto.
     - Con `unido` o `ya_miembro`: actualiza el perfil, borra el cursor de `eventos`, llama a `requestSync()` y navega a la primera pestaña del rol.
   - `src/app/unirse.tsx` y `src/screens/UnirseEventoScreen.tsx`: campo de código accesible, botón "Escanear QR" y botón "Cerrar sesión".
7. **Escaneo del QR (TASK-32).**
   - `npx expo install expo-camera`. Plugin en `app.json`: `["expo-camera", { "cameraPermission": "Your Way usa la cámara para escanear el QR del evento.", "recordAudioAndroid": false }]`.
   - `src/app/unirse-qr.tsx` y `src/screens/EscanearQrEventoScreen.tsx` usan `CameraView`, `barcodeScannerSettings={{ barcodeTypes: ['qr'] }}`, `onBarcodeScanned` y `useCameraPermissions()`. La API está comprobada en https://docs.expo.dev/versions/v58.0.0/sdk/camera/.
   - Solo se procesa el primer QR válido mientras dura la unión.
   - Reutiliza `useMembresia`.
8. **Abandonar y finalizar.**
   - Botón "Abandonar evento" en la cabecera de las pestañas para miembros (junto a "Cerrar sesión").
   - "Finalizar evento" está en el dashboard del `ADMIN`.
   - Ambos usan `confirmAction` de `src/utils/dialogs.ts` con el botón "Sí, estoy seguro" y "Cancelar".
   - Requieren red.
   - Al terminar:
     - Al abandonar, el perfil queda sin evento y la app va a `/unirse`.
     - Al finalizar, el `ADMIN` vuelve al Resumen sin evento activo.
9. **Mapa con el rol del evento.**
   - `supabaseMapDataSource` deja de leer `users.role`. El `role` local de cada usuario sale de `evento_miembros.rol` del evento; si no es miembro, se guarda `ATTENDEE`.
   - El selector de evento del mapa muestra solo el evento del perfil (o el evento activo del `ADMIN`).
   - `esStaff(rol)` se sustituye por `puedeEditarEvento(perfil)` en `src/domain/auth/roles.ts`, con tests. Devuelve `true` para el `STAFF` del evento y para el `ADMIN` organizador. `MapScreen` lo usa para mostrar la edición de stands. Es solo UX: la RLS de INSERT y UPDATE de `stands` no cambia en esta spec.

## 5. Historias de Usuario

### [US-09b.1] Crear mi evento con sus dos QR (TASK-30)
- **Como** administrador (`ADMIN`)
- **Quiero** crear un evento con un QR para staff y otro para asistentes
- **Para** que cada persona entre con el rol que le corresponde

**Criterios de Aceptación (Definition of Done):**
- [ ] Irene (sin evento) crea un evento sin red y en SQLite quedan `codigo` y `codigo_staff` de 6 caracteres del alfabeto sin ambiguos, distintos entre sí.
- [ ] Al sincronizar, el evento aparece en Supabase con `organizador_id` = Irene y los mismos códigos.
- [ ] El dashboard muestra "QR para asistentes" y "QR para staff", cada uno con `your-way://unirse?codigo=<código>` y el código en texto.
- [ ] Con un evento activo, "Crear evento" muestra "Finaliza tu evento actual antes de crear otro" y no crea nada.
- [ ] Un segundo evento activo del mismo `ADMIN` insertado por REST falla.
- [ ] Un `USER` que inserta un evento por REST recibe un error.
- [ ] Irene no ve `YWDEMO`; Elena solo ve `YWDEMO`.
- [ ] `tests/codigoEvento.test.mjs` cubre la generación, el alfabeto, la normalización y la lectura del QR.

### [US-09b.2] Unirme a un evento con código o QR (TASK-31, TASK-32)
- **Como** usuario (`USER`)
- **Quiero** escribir el código o escanear el QR del evento
- **Para** entrar con el rol del QR y ver su contenido

**Criterios de Aceptación (Definition of Done):**
- [ ] Nora, sin evento, solo ve la pantalla "Unirse a un evento".
- [ ] Nora escanea el QR de asistentes del evento de Irene, recibe "Te has unido a «<título>»" y ve Pasaporte, Escáner y Mapa.
- [ ] Hugo escanea el QR de staff, recibe "Te has unido a «<título>» como staff" y ve Resumen (solo lectura), Mapa y Puertas.
- [ ] Ana escribe ` ywdemo ` y recibe "Ya eres miembro de «Presentación Your Way»". No se crean filas nuevas.
- [ ] Un miembro de otro evento recibe "Ya perteneces a otro evento. Abandónalo para unirte a este".
- [ ] Un `ADMIN` que llama a la RPC recibe `es_admin` y la app muestra "Los administradores no se unen a eventos".
- [ ] Un código de un evento finalizado muestra "Este evento ha finalizado".
- [ ] Un código con formato inválido muestra "El código tiene 6 letras o números" y no llama a Supabase.
- [ ] Un código inexistente muestra "No existe ningún evento con ese código".
- [ ] Sin red, se muestra "Necesitas conexión para unirte a un evento" y no se llama a Supabase.
- [ ] Un QR que no empieza por `your-way://unirse?codigo=` muestra "Este QR no es de un evento de Your Way" y no llama a Supabase.
- [ ] Si se deniega el permiso de cámara, se muestra "Sin permiso de cámara. Escribe el código del evento." y se vuelve al campo de código.
- [ ] Un mismo QR detectado varias veces produce una sola llamada a la RPC.
- [ ] La RPC llamada sin sesión devuelve error y no crea filas.
- [ ] Un `USER` que inserta en `evento_miembros` por REST recibe un error.
- [ ] Un miembro no ve por REST ni en la app eventos ni stands de otros eventos.
- [ ] Tras unirse una vez, la app arranca sin red con el mismo evento y las mismas pestañas.
- [ ] En el Mapa, Hugo (`STAFF` del evento) e Irene (`ADMIN` organizadora) ven la edición de stands. Nora (`ATTENDEE`) no la ve.

### [US-09b.3] Asignar VIP y EXHIBITOR (TASK-30)
- **Como** administrador
- **Quiero** cambiar el rol de los miembros de mi evento
- **Para** dar el rol de VIP o expositor y corregir roles equivocados

**Criterios de Aceptación (Definition of Done):**
- [ ] El dashboard de Irene lista los miembros de su evento con nombre y rol.
- [ ] Irene cambia el rol de Nora a `VIP` y, al volver a abrir la app con red, Nora ve el rol nuevo.
- [ ] Un `USER` que cambia su propio `evento_miembros.rol` por REST recibe un error.
- [ ] Sin red, la lista muestra "Necesitas conexión para gestionar miembros".

### [US-09b.4] Abandonar el evento y finalizarlo
- **Como** miembro, o como administrador
- **Quiero** abandonar el evento, o finalizarlo si soy el administrador
- **Para** corregir un QR equivocado o cerrar el evento y crear otro

**Criterios de Aceptación (Definition of Done):**
- [ ] "Abandonar evento" pide confirmación con "Sí, estoy seguro" y "Cancelar". Cancelar no cambia nada.
- [ ] Al confirmar, la fila de `evento_miembros` queda con `deleted_at`, el usuario va a "Unirse a un evento" y puede unirse con otro QR.
- [ ] Hugo, unido como staff por error, abandona y vuelve a unirse con el QR de asistentes como `ATTENDEE`.
- [ ] "Finalizar evento" pide la misma confirmación. Al confirmar, el evento tiene `finalizado_at`, todos sus miembros salen y los dos códigos devuelven "Este evento ha finalizado".
- [ ] Tras finalizar, Irene puede crear un evento nuevo.
- [ ] Sin red, abandonar y finalizar muestran "Necesitas conexión para…" y no cambian nada.
- [ ] `npm run test:domain`, `npx tsc --noEmit`, `npx expo lint` y `npm test` pasan.

## 6. Decisiones Tomadas y Descartadas

- **Sí:** rol global `ADMIN`/`USER` y rol por evento en `evento_miembros.rol`. La misma persona puede ser staff en un evento y asistente en otro.
- **No:** mantener `STAFF` como rol global de organizador (Spec 08). No distingue a quien organiza de quien trabaja en el evento.
- **Sí:** mantener `VIP` y `EXHIBITOR`. Los usan el control de accesos (Spec 05) y la Spec 13 (#64, #66).
- **Sí:** `VIP` y `EXHIBITOR` los asigna el `ADMIN` desde la lista de miembros. Nadie consigue un rol especial solo con una foto del QR.
- **No:** un QR por cada rol. Cualquiera con el QR de VIP o de expositor entraría con ese rol.
- **Sí:** dos códigos distintos (`codigo`, `codigo_staff`). Un parámetro `&rol=STAFF` en la URL se podría editar.
- **Sí:** 6 caracteres sin `0`, `O`, `1`, `I` ni `L`, generados en el móvil. Se dictan fácil y el evento se crea sin red.
- **No:** generarlos en Supabase. Un evento creado offline no tendría códigos hasta sincronizar.
- **Sí:** un evento activo por `ADMIN` y un evento a la vez por `USER`. No hace falta elegir evento activo y las pestañas salen de un único rol.
- **No:** varios eventos por usuario con selector. Añade estado y pantallas que hoy no se necesitan.
- **Sí:** finalizar es una acción explícita del `ADMIN`. Permite alargar o cerrar antes de `fecha_fin`.
- **No:** finalizar al pasar `fecha_fin`. No dejaría crear otro evento hasta esa hora.
- **Sí:** al finalizar, los miembros salen (`deleted_at`) y sus datos quedan en Supabase. Vuelven a "sin evento" y pueden unirse a otro.
- **Sí:** unirse, abandonar, finalizar y gestionar miembros requieren red. Hay que saber al momento si ha funcionado; encolarlo crearía conflictos de pertenencia.
- **Sí:** RPC `SECURITY DEFINER` para unirse, abandonar y finalizar. La RLS no permite a un `USER` insertar ni actualizar `evento_miembros`.
- **No:** abrir el INSERT de `evento_miembros` a `user_id = auth.uid()`. Cualquiera se uniría a cualquier evento conociendo su `id`.
- **Sí:** `ya_miembro` no cambia el rol. Para cambiar de QR se abandona el evento; así se evita que un asistente suba a staff escaneando otro QR.
- **Sí:** el `STAFF` del evento crea stands, salas, logros y premios. El `ADMIN` crea el evento y puede modificar lo mismo que el staff. Las Specs 11 y 12 aplican este reparto (#56–#59, #62–#64).
- **Sí:** el `ADMIN` no es miembro de su evento; lo ve por `organizador_id`. Evita mezclar el rol de organizador con los roles del evento.
- **Sí:** confirmación con botón "Sí, estoy seguro" (`confirmAction`). Es suficiente y ya existe en `src/utils/dialogs.ts`.
- **No:** obligar a escribir "si estoy seguro". Es más lento y no aporta más seguridad, porque se puede volver a unir.
- **Sí:** `users.role` de SQLite pasa a guardar el rol en el evento, sin cambiar su `CHECK`. Evita reconstruir la tabla y mantiene el mapa, el dashboard y `accessValidator`.
- **No:** reconstruir `users` en SQLite para admitir `ADMIN`. Riesgo de migración sin beneficio: los `ADMIN` no se guardan en local.
- **Sí:** `organizador_id` se crea en esta spec. Hace falta para "un evento activo por ADMIN" y para la visibilidad. La Spec 10 lo reutiliza.
- **Sí:** tras unirse se borra el cursor de `eventos` y se sincroniza. La bajada es incremental y el evento recién visible puede ser anterior al cursor.
- **Sí:** `expo-camera` (`CameraView`, `useCameraPermissions`), `react-native-qrcode-svg` (usa `react-native-svg`, ya instalado) y `expo-crypto`. El dominio recibe la función de bytes por parámetro.
- **Sí:** todo en una sola spec, por decisión del equipo, aunque cambia el modelo de roles de la Spec 08.
- **Sí (2026-12-07):** alta de organizadores por correo. Quien quiera organizar crea su cuenta normal en la app (`USER`) y escribe a `i32gacoj@uco.es` desde el mismo email (enlace «Escríbenos» en la pantalla de unirse, `domain/auth/altaOrganizador.ts`); el equipo le pone `users.role = 'ADMIN'` en Supabase (procedimiento en `supabase/README.md`).
- **No:** autoservicio (RPC «hacerme organizador») ni solicitudes con aprobación dentro de la app. El alta es un proceso de back-office; la aprobación con un tercer rol no compensa en este proyecto.
- **No:** crear nosotros las cuentas de los organizadores. Habría que inventar y enviar contraseñas.

## 7. Riesgos Identificados

| Riesgo | Mitigación |
| --- | --- |
| Cambiar `users.role` rompe código y policies de la Spec 08 | La migración sustituye `is_staff()` por `is_admin()` en el mismo fichero. Los tests de `auth.test.mjs` y `demoSeed.test.mjs` se actualizan en el paso 2. |
| Un `ADMIN` crea offline un evento teniendo otro activo en el servidor | Comprobación local con `puedeCrearEvento`. Si aun así choca con `eventos_un_activo_por_admin`, la fila sigue `pending` y el dashboard lo avisa. |
| Dos móviles generan offline el mismo código | `UNIQUE` en Supabase. Ante `23505`, se asigna un código nuevo y se reintenta. |
| Alguien fotografía el QR de staff | El `ADMIN` ve el rol de cada miembro y lo corrige desde la lista. |
| Fuerza bruta contra `unirse_a_evento` | Solo usuarios autenticados, espacio de 887 millones por código y sin datos en `no_existe`. Un límite de intentos iría en otra spec. |
| El perfil guardado tiene un evento ya finalizado o abandonado en otro dispositivo | Se relee al abrir la app con red y al reconectar (mecanismo de la Spec 08). Sin red se acepta el dato guardado; la RLS impide sincronizar datos del evento. |
| Eventos ajenos guardados en el móvil antes de esta spec | Se acepta. Solo afecta a dispositivos de desarrollo; reinstalar la app los limpia. |
| Eventos remotos sin `organizador_id` dejan de verse | Se acepta. Solo existe el evento demo, que se asigna a Elena en la migración. |
| La cámara solo funciona en dispositivo físico | TASK-32 se prueba en dispositivo con development build. El código escrito sirve en el emulador. |

## Lo que **no** incluye este spec

- Foto del mapa, aforo global y bloqueo de la unión por aforo (Spec 10).
- RLS por pertenencia del resto de tablas.
- Varios eventos por usuario, reabrir eventos y regenerar o caducar códigos.
- Deep links desde la cámara del sistema, gestión de `ADMIN` desde la app y sincronización completa de `evento_miembros` a SQLite.

Cada uno de estos puntos, cuando llegue, irá en su propio spec.
