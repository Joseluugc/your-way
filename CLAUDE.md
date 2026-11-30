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

- `src/app/` — solo rutas; reexportan pantallas de `src/screens/`. `login` sin sesión; con sesión, `(tabs)/` filtradas por rol (`domain/auth/roles.ts`, `Tabs.Protected`): STAFF ve `index` (Resumen), `mapa`, `puertas`; ATTENDEE/VIP/EXHIBITOR ven `pasaporte`, `escaner`, `mapa`. `nfc` (PoC) solo en `__DEV__`. `puertas`, `pasaporte` y `escaner` aún usan `ProximamenteScreen`. El filtrado es UX: la autorización real es RLS.
- `src/domain/` — lógica pura, **sin imports de React Native ni Expo** (los tests la ejecutan con Node). Subdominios: `auth`, `map`, `nfc`, `b2b`, `gamification`, `events` (bus), `notifications`, `sync`, `accessibility`. Define puertos (`MapRepositoryPort`, `MapRemoteDataSource`, `NfcReaderPort`, `GamificationRepositoryPort`…) que implementan `database/`, `sync/` y `nfc/`.
- `src/database/` — esquema y migraciones locales en `initializeDatabase.ts` (`your-way-v2.db`), repositorios SQLite (mapa, eventos, NFC, accesos, gamificación, notificaciones, dashboard) y datos demo (`demoSeedData.ts`, debe coincidir con `supabase/seed.sql`; lo comprueba `tests/demoSeed.test.mjs`).
- `src/sync/` + `src/lib/supabase.ts` — adaptadores Supabase (`eventosSync`, `supabaseMapDataSource`, `supabaseAuth`). Login con email y contraseña (Spec 08); **no hay sesiones anónimas**. `ensureSession()` solo comprueba/renueva la sesión guardada: sin sesión devuelve `false` y la sincronización se omite.
- `src/nfc/` — `NfcManagerReader`, adaptador de `react-native-nfc-manager` para `NfcReaderPort`.
- Gamificación (Spec 04, en desarrollo; diseño en `specs/004-gamification-passport/`): dominio en `src/domain/gamification/`, persistencia en `database/GamificationRepository.ts`, composición en `providers/GamificationProvider.tsx`. Se comunica con otros módulos solo por eventos (`src/domain/events/eventBus.ts`) y por `IRankingProjectionPort`.
- `src/providers/` — anidados en `_layout.tsx` dentro de `SQLiteProvider`: `AuthProvider` → `SyncProvider` (sincroniza al montar y al recuperar conexión con `expo-network`) → `GamificationProvider` → `NotificationProvider`.

## Sincronización offline-first

- Escribe siempre primero en SQLite y marca la fila como pendiente; nunca bloquees la UI esperando a la red.
- Subida: upsert por `id` de las filas pendientes; bajada incremental ordenada por `updated_at` con cursor en `local_sync_state`.
- `updated_at` remoto lo fija un trigger del servidor: no lo envíes en el upsert.
- Borrado lógico con `deleted_at` (no hay policy de DELETE en Supabase).
- `syncEventos` serializa ejecuciones (una a la vez, repite si se pidió otra mientras corría).
- Ojo: `eventos.sync_status` usa `'pending' | 'synced'`, `stands.sync_status` usa `'PENDING' | 'SYNCED'` y las tablas de gamificación usan `synced INTEGER (0 | 1)`.

## Base de datos

- Cambios de esquema local: añade una migración **al final** del array `MIGRATIONS` de `initializeDatabase.ts` (versionado con `PRAGMA user_version`; nunca edites una ya publicada).
- Cambios de esquema remoto: nuevo fichero numerado en `supabase/migrations/` (hoy `0001`–`0004`) y refleja el resultado en `schema.sql`. Orden de aplicación y seeds en `supabase/README.md`.
- Remoto: UUID v4 en todas las tablas; las 8 principales llevan `created_at`, `updated_at`, `deleted_at`. RLS para `authenticated` (SELECT/INSERT/UPDATE, sin DELETE). `users.id = auth.uid()` (alta por trigger como `ATTENDEE`); solo un STAFF cambia `role` o escribe en `evento_miembros`. `xp_transactions` es append-only.
- Diagramas ER actualizados en `README.md` (sección *Base de datos*): mantenlos al día al cambiar el esquema.

## Convenciones

- TypeScript `strict`, sin `any`. Código, comentarios, commits y UI en español.
- Commits: descripción en infinitivo + referencia a la historia, p. ej. `implementar X [US-03.5]`.
- Ramas por persona/feature; a `main` solo por Pull Request.
- Especificaciones en `specs/`: 01, 03, 06, 07 y 08 implementadas; 02 NFC (PoC), 04 gamificación (base, diseño en `specs/004-gamification-passport/`) y 05 B2B/accesos (dominio) en desarrollo. Skills de Spec Kit en `.github/skills/` (enlazadas desde `app-eventos/.claude/skills`).
- El NFC requiere dispositivo físico y development build (`react-native-nfc-manager` ya instalado); no funciona en Expo Go, emulador ni web.
