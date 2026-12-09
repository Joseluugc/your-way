# Minijuegos del reto

Fuente de los minijuegos que la app ejecuta dentro de una WebView (Spec 13b, TASK-47). Este código usa el DOM y Canvas 2D: **Metro no lo empaqueta**. Solo entra en la app el módulo generado `src/minijuegos/generado/juegosHtml.ts`.

## Origen

Los juegos y el motor son una copia sin cambios de [arcade-vault](https://github.com/Joseluugc/arcade-vault), un repositorio del equipo.

- Commit de origen: `29bb9fa3c89e2c27bd1c11a2bbddeacf54a57a2e`
- Ficheros copiados (de `games/` a `minijuegos/`):
  - `engine/types.ts`, `engine/input.ts`, `engine/loop.ts`, `engine/palette.ts`
  - `serpentina/index.ts`
  - `caida/index.ts`, `caida/pieces.ts`
  - `bloque-buster/index.ts`, `bloque-buster/levels.ts`
  - `gloton/index.ts`, `gloton/maze.ts`
  - `invasores/index.ts`
  - `rocas/index.ts`

arcade-vault no declara licencia. Se usa con permiso de su autor.

No edites estos ficheros: deben seguir siendo idénticos a los del commit de origen. Para comprobarlo, compara `git hash-object <fichero>` con el blob del árbol de ese commit en arcade-vault. La adaptación al móvil vive en `runtime/` y `entradas/`.

## Estructura

- `engine/` y una carpeta por juego (`serpentina/`, `caida/`, `bloque-buster/`, `gloton/`, `invasores/`, `rocas/`): copia de arcade-vault.
- `runtime/`: entrada táctil por mensajes y arranque del juego dentro del HTML.
- `entradas/`: un punto de entrada por juego, que empaqueta `scripts/build-minijuegos.mjs`.
- `tsconfig.json`: incluye la lib DOM. El `tsconfig.json` de la app excluye esta carpeta.

## Cómo añadir un juego nuevo al catálogo

1. Copia `games/<id>/` de arcade-vault a `minijuegos/<id>/`, sin cambios, y anota el commit en este README.
2. Crea `minijuegos/entradas/<id>.ts` con `arrancar(<id>Game)`.
3. Añade el id a la lista de juegos de `scripts/build-minijuegos.mjs`.
4. Añade el id a `IdMinijuego` y su `MinijuegoMeta` con los controles a `MINIJUEGOS` (`src/domain/minijuegos/catalogo.ts`). Usa solo teclas de `CodigoTecla`; si el juego necesita otra, amplía el tipo.
5. Ejecuta `npm run minijuegos:build` y commitea `src/minijuegos/generado/juegosHtml.ts`.
6. Ejecuta `npm run test:domain` y prueba el juego desde un reto: añádelo a un estand con «Añadir juego» y escanéalo como asistente.
