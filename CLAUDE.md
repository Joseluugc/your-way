# CLAUDE.md

Guía para Claude Code en este repositorio. Visión general del producto en [`README.md`](README.md); reglas del equipo en [`constitution.md`](constitution.md).

## Proyecto

**Your Way**: app móvil offline-first de gestión de eventos con pulseras NFC (asignatura ISM). Todo el código vive en `app-eventos/` (Expo 58, React Native 0.88, Expo Router, TypeScript estricto). Backend: Supabase.

Antes de tocar APIs de Expo/React Native, sigue [`app-eventos/AGENTS.md`](app-eventos/AGENTS.md): consulta la documentación versionada de Expo y no te fíes de la memoria.

## Comandos (desde `app-eventos/`)

```bash
npm start                # Expo dev server
npm run lint             # ESLint (expo lint)
npx tsc --noEmit         # typecheck
npm run test:domain      # tests de dominio (node:test, tests/*.test.mjs)
npm test                 # Jest (__tests__/ y tests/*.test.mjs)
npx expo install <pkg>   # SIEMPRE para añadir dependencias
```

Ejecuta lint, typecheck y tests antes de dar una tarea por terminada. La CI (`.github/workflows/ci.yml`) ejecuta `test:domain`, `tsc`, `expo lint` y `npm test` en cada PR y push a `main`.

Requiere `app-eventos/.env.local` con `EXPO_PUBLIC_SUPABASE_URL` y `EXPO_PUBLIC_SUPABASE_KEY` (ver `.env.example`); `src/lib/supabase.ts` lanza un error al importarse si faltan.

## Arquitectura

Hexagonal / DDD, flujo `app → screens → hooks → database | sync → domain`:

- `src/app/` — solo rutas; reexportan pantallas de `src/screens/`. La navegación sale del perfil (`domain/auth/roles.ts`, `pestanasPorPerfil`) con `Stack.Protected` en `_layout.tsx` y `Tabs.Protected` en `(tabs)/_layout.tsx`:
  - Sin sesión: `login`.
  - `USER` sin evento: solo `unirse` (código) y `unirse-qr` (cámara).
  - `ADMIN` y `STAFF` del evento: `index` (Resumen), `mapa`, `puertas`.
  - `ATTENDEE`/`VIP`/`EXHIBITOR` del evento: `pasaporte`, `escaner`, `mapa`.
  - `nfc` (PoC) solo en `__DEV__`. `puertas` es `DoorAccessScreen` (control de accesos, US-5.2), `pasaporte` es `PassportScreen` y `escaner` es `ScannerScreen` (sellos por NFC, TASK-22: `domain/nfc/stampScan.ts` → `StampRepository` → `domain/gamification/stamp.ts`, que guarda en `user_stamps` con +100 XP; tras un sello nuevo `useStampScanner` deja `standParaValorar` para el `ValorarStandModal` de la TASK-53).
  - Al cambiar el perfil (unirse, abandonar) no se navega a mano: las guardas llevan a la pantalla que toca. El filtrado es UX: la autorización real es RLS.
- `src/domain/` — lógica pura, **sin imports de React Native ni Expo** (los tests la ejecutan con Node). Subdominios: `auth`, `eventos` (códigos y QR, evento activo, membresía), `map`, `nfc`, `b2b`, `gamification`, `events` (bus), `notifications`, `sync`, `accessibility`. Define puertos (`MapRepositoryPort`, `MapRemoteDataSource`, `NfcReader`, `MembresiaRemotePort`, `GamificationRepositoryPort`…) que implementan `database/`, `sync/` y `nfc/`.
- `src/database/` — esquema y migraciones locales en `initializeDatabase.ts` (`your-way-v2.db`), repositorios SQLite (mapa, eventos, NFC, accesos, gamificación, notificaciones, dashboard) y datos demo (`demoSeedData.ts`, debe coincidir con `supabase/seed.sql`; lo comprueba `tests/demoSeed.test.mjs`).
- `src/sync/` + `src/lib/supabase.ts` — adaptadores Supabase (`eventosSync`, `supabaseMapDataSource`, `supabaseAuth`, `supabaseMembresia`). Login con email y contraseña (Spec 08); **no hay sesiones anónimas**. `ensureSession()` solo comprueba/renueva la sesión guardada: sin sesión devuelve `false` y la sincronización se omite.
- Roles (Spec 09b): `users.role` remoto es global (`ADMIN` crea eventos, `USER` se une); el rol en cada evento está en `evento_miembros.rol` (`STAFF`/`ATTENDEE`/`VIP`/`EXHIBITOR`). `PerfilActivo` (`yourway:perfil`) guarda `rol` global y `evento: { id, titulo, rol } | null`; el `ADMIN` no es miembro de su evento (`eventos.organizador_id`). Unirse, abandonar, finalizar y gestionar miembros van por RPC o con red, **nunca se encolan**. Los dos códigos de evento (`codigo`, `codigo_staff`) se generan en el móvil con `expo-crypto` (`src/lib/bytesAleatorios.ts`).
- `src/nfc/` — adaptadores de `NfcReader` (`domain/nfc/nfcReader.ts`): `NfcManagerReader` (real, `react-native-nfc-manager`), `SimulatedNfcReader` (elige una etiqueta de `nfc_tags`; Expo Go, web, emulador) y `AutoNfcReader`, que usa el real si hay hardware y, solo en `__DEV__`, el simulado si no. Las pantallas leen con `useNfcReader()` y resuelven el uid con `resolveTagUid` (`domain/nfc/nfcTag.ts`), que compara uid normalizados (el seed los guarda con `:`).
- Evento con aforo y plano (Spec 11): el `ADMIN` crea el evento (`CreateEventScreen`) con `aforo_global` obligatorio (`1..2147483647`) y un plano opcional (JPEG/PNG/WebP, ≤ 5 MiB, validado en `domain/eventos/validarEventoMapa.ts`), elegido con `expo-image-picker` y copiado a `documentDirectory` (`database/eventMapFileStorage.ts`). Solo el organizador edita aforo y plano (`EditEventScreen`, desde Resumen; `domain/eventos/permisosEvento.ts`). `syncEventos` llama a `syncEventMaps` (`sync/eventMapsSync.ts`): sube el binario al bucket privado `event-maps` (ruta `<evento_id>/<uuid>.<ext>`), después fija `eventos.mapa_path` y descarga con signed URLs efímeras (nunca se guardan). El mapa dibuja la imagen en modo `contain` y proyecta stands y zonas con `domain/map/mapImageProjection.ts`. La RPC `unirse_a_evento` rechaza altas con `aforo_completo` cuando los miembros activos alcanzan `aforo_global` (el `ADMIN` no cuenta). El último recuento de miembros se guarda en `evento_miembros_resumen_local` (`database/eventMemberCountCache.ts`) para mostrarlo sin conexión.
- Salas y fases del evento (Spec 12, en desarrollo; TASK-39 y TASK-40 hechas): el evento nace **en preparación** (`eventos.abierto_at = NULL`, `domain/eventos/faseEvento.ts`) y solo admite el `codigo_staff` (`unirse_a_evento` devuelve `en_preparacion` con el de asistentes); el `ADMIN` organizador lo abre con la RPC `abrir_evento` (con red, irreversible). Una sala es una fila de `zones` con un polígono de 3 a 20 vértices en `area_json` (coordenadas 0–100, sin solapes; `domain/map/areaSala.ts`). La sala de un stand (`stands.zone_id`) no se elige: la calcula `asignarSalaDeStand` (`domain/map/standZoneAssignment.ts`) con punto en polígono (el borde cuenta como dentro). Las salas no dan bonificaciones de XP. Crear stands y salas lo pueden hacer el `STAFF` y el `ADMIN` organizador (`puede_gestionar_evento`); borrarlos, solo con el evento en preparación, por las RPC `borrar_stand`/`borrar_sala` (borrado lógico, con red, sin encolar). Un trigger impide cambiar `deleted_at` y `creado_por` de `stands`/`zones` fuera de esas RPC. Pendiente: logros de stands y salas, progreso y premios de salida (TASK-41 a TASK-44).
- Gamificación (Spec 04, en desarrollo; diseño en `specs/004-gamification-passport/`): dominio en `src/domain/gamification/`, persistencia en `database/GamificationRepository.ts`, composición en `providers/GamificationProvider.tsx`. Se comunica con otros módulos solo por eventos (`src/domain/events/eventBus.ts`) y por `IRankingProjectionPort`.
- Valoraciones (Spec 14a): `stand_ratings` y `event_ratings` (una por persona y evento, comentario opcional) son inmutables. `syncGamification` (`domain/gamification/syncGamification.ts`, adaptador `sync/supabaseGamificationRemote.ts`) las sube y baja la media de cada stand del evento activo (RPC `ranking_stands`) a `ranking_cache`; el `ADMIN` organizador baja también las `event_ratings` de su evento. La lanza `GamificationProvider` al montar, al recuperar la red y con `useGamification().sincronizarValoraciones()` tras cada valoración (la llama la Spec 14b).
- `src/providers/` — anidados en `_layout.tsx` dentro de `SQLiteProvider`: `AuthProvider` → `SyncProvider` (sincroniza al montar y al recuperar conexión con `expo-network`) → `GamificationProvider` → `NotificationProvider` → `NfcReaderProvider` (lector NFC único y selector del simulador).

## Sincronización offline-first

- Escribe siempre primero en SQLite y marca la fila como pendiente; nunca bloquees la UI esperando a la red.
- Subida: upsert por `id` de las filas pendientes; bajada incremental ordenada por `updated_at` con cursor en `local_sync_state`.
- `updated_at` remoto lo fija un trigger del servidor: no lo envíes en el upsert.
- Borrado lógico con `deleted_at` (no hay policy de DELETE en Supabase).
- `syncEventos` serializa ejecuciones (una a la vez, repite si se pidió otra mientras corría).
- Ojo: `eventos.sync_status` usa `'pending' | 'synced'`, `stands.sync_status` usa `'PENDING' | 'SYNCED'` y las tablas de gamificación usan `synced INTEGER (0 | 1)`.
- `eventos` se sube fila a fila: un `23505` por `eventos_un_activo_por_admin` deja la fila `pending` y avisa en el dashboard; por un código repetido se regeneran los códigos. `finalizado_at` solo se baja (lo cambia la RPC `finalizar_evento`).
- Valoraciones (Spec 14a): una fila rechazada por RLS (`42501`) o por un `CHECK` (`23514`) se descarta (`synced = 1` y aviso en consola) para no bloquear la cola; un `23503` o un error de red la deja pendiente. Nunca se envía `stand_ratings.evento_id`: lo fija un trigger.
- El plano lleva su propio estado (`eventos.mapa_sync_status`): el evento no pasa a `synced` hasta que la fila remota y la imagen estén confirmadas. Si falla Storage, el evento remoto queda válido con `mapa_path = NULL` y el local sigue `pending` para reintentar.

## Base de datos

- Cambios de esquema local: añade una migración **al final** del array `MIGRATIONS` de `initializeDatabase.ts` (versionado con `PRAGMA user_version`; nunca edites una ya publicada).
- Cambios de esquema remoto: nuevo fichero numerado en `supabase/migrations/` (hoy `0001`–`0012`) y refleja el resultado en `schema.sql`. Orden de aplicación, seeds y scripts de `supabase/verificacion/` en `supabase/README.md`. El proyecto remoto tiene aplicadas hasta la `0012` (la 0007–0009 con el MCP de Supabase el 2026-12-02; la 0010 y la 0011 están aplicadas pero no figuran en el historial de migraciones, comprobado el 2026-12-04; la 0012 se aplicó desde el SQL Editor el 2026-12-04 y `verificacion/07_valoraciones.sql` salió todo `true`); al añadir una migración, aplícala también allí, porque la app sube columnas nuevas en cuanto se mergea.
- Remoto: UUID v4 en todas las tablas; las 8 principales llevan `created_at`, `updated_at`, `deleted_at`. RLS para `authenticated` (SELECT/INSERT/UPDATE, sin DELETE). `users.id = auth.uid()` (alta por trigger como `USER`); solo un `ADMIN` cambia `role`. `eventos`, `stands` y `evento_miembros` solo los ven el organizador y los miembros activos (`es_organizador`, `es_miembro`); `evento_miembros` no admite INSERT desde el cliente (solo las RPC `SECURITY DEFINER`) y solo el organizador cambia roles.
- `users.role` local **no** es el rol global: guarda el rol del usuario en el evento (lo usan el mapa, el dashboard y `accessValidator`). Las cuentas `ADMIN` no se guardan en el `users` local. `xp_transactions` es append-only.
- Diagramas ER actualizados en `README.md` (sección *Base de datos*): mantenlos al día al cambiar el esquema.

## Convenciones

- TypeScript `strict`, sin `any`. Código, comentarios, commits y UI en español.
- Commits: descripción en infinitivo + referencia a la historia, p. ej. `implementar X [US-03.5]`.
- Ramas por persona/feature; a `main` solo por Pull Request.
- Especificaciones en `specs/`: 01, 03, 06, 07 y 08 implementadas; 09a (UI del pasaporte) y 10 (dominio del pasaporte y valoraciones) implementadas; 09b (unión a eventos por código y QR) y 11 (creación de evento con mapa y aforo) implementadas, pendientes de validar en dispositivo; 12 (salas y premios) redactada y en desarrollo; 13 (retos de stands) pendiente de redactar; 02 NFC (PoC), 04 gamificación (base, diseño en `specs/004-gamification-passport/`) y 05 B2B/accesos (dominio) en desarrollo. Skills de Spec Kit en `.github/skills/` (enlazadas desde `app-eventos/.claude/skills`).
- El NFC requiere dispositivo físico y development build (`react-native-nfc-manager` ya instalado); no funciona en Expo Go, emulador ni web. Lo mismo el escáner de QR (`expo-camera`, plugin en `app.json`). `expo-image-picker` (selector del plano) también declara su plugin en `app.json`: tras añadirlo hace falta un development build nuevo.
