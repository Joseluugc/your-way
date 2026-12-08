# Spec 13b: Catálogo de Minijuegos del Reto

**Tarea:** TASK-47 (#65) — Catálogo de Minijuegos del Reto
**Owner:** @Samu
**Rama:** `Samu`
**Prioridad:** Media · 3 puntos
**Estado:** 📝 Implementado
**Depende de:** Spec 01 (arquitectura base). Se redacta en paralelo con la Spec 13 (retos de stands, TASK-45), que todavía no existe en `specs/`: la Spec 13 consume el contrato de esta spec.
**Desbloquea:** TASK-48 (#66, configurar el reto de un stand), TASK-49 (#67, jugar el reto para conseguir el sello)
**Fecha:** 2026-12-04
**Objetivo:** Que la app incluya un catálogo de minijuegos adaptados de arcade-vault, jugables sin conexión con controles táctiles, a través de un componente común que devuelve la puntuación final.

## 1. Descripción Funcional

Los juegos de [arcade-vault](https://github.com/Joseluugc/arcade-vault) están escritos para el navegador. Dibujan en un `<canvas>` 2D de 640×480 y leen el teclado. Cumplen el contrato `GameDefinition` de `games/engine/types.ts`: `create(ctx)` devuelve una instancia con `update(dtMs)` y `render(g)`, y el juego avisa con `ctx.onGameOver(finalScore)` al terminar.

La app los ejecuta dentro de una WebView de `react-native-webview`. Cada juego se empaqueta en un HTML autónomo que viaja dentro de la app como string. Nada se descarga en tiempo de ejecución, así que se juega en modo avión.

El teclado se sustituye por botones táctiles dibujados en React Native. Cada botón envía a la WebView la tecla que espera el juego (`ArrowLeft`, `Space`…). Dentro del HTML, un `InputState` alimentado por esos mensajes sustituye a los listeners de teclado. Los juegos no cambian.

La pantalla del reto (Spec 13) solo usa el componente `MinijuegoReto` y el catálogo `MINIJUEGOS`. No sabe qué juego se ejecuta. Recibe la puntuación final una sola vez y decide si el reto se supera, cuenta los intentos y ofrece «Jugar otra vez».

Esta entrega incluye dos juegos: **serpentina** y **caída**. Los otros cuatro de arcade-vault se añaden después con la guía del apartado 3.

## 2. Alcance

**Incluido:**

- Copia del motor de arcade-vault (`types.ts`, `input.ts`, `loop.ts`, `palette.ts`) y de los juegos `serpentina` y `caida` en `app-eventos/minijuegos/`, con créditos de origen.
- Runtime del HTML: canvas 640×480 escalado en modo `contain` y pixelado, bucle de `loop.ts`, entrada por mensajes y puente hacia React Native.
- Script `scripts/build-minijuegos.mjs` con esbuild que genera `src/minijuegos/generado/juegosHtml.ts` (se commitea).
- Dominio en `src/domain/minijuegos/`: catálogo, mensajes del puente con su parser y máquina de estados de la partida.
- Componente `MinijuegoReto` y controles táctiles por juego.
- Límite de tiempo opcional gestionado por el componente.
- Pausa automática al pasar la app a segundo plano.
- Pantalla «no disponible» para un `juegoId` que esta versión no conoce.
- Pantalla de prueba `minijuegos` solo en `__DEV__`, como la PoC de `nfc`.
- Guía «Cómo añadir un juego nuevo al catálogo».

**Fuera de alcance:**

- Modelo de retos, umbral de puntuación, intentos, RLS, sincronización y flujo NFC → sello: Spec 13.
- Botón «Jugar otra vez» y recuento de intentos: Spec 13.
- Selector de minijuego del EXHIBITOR (TASK-48).
- Los juegos glotón, bloque-buster, invasores y rocas.
- Puntuaciones máximas, rankings de juego o persistencia de partidas.
- Sonido.
- Versión Skia de los juegos.

## 3. Modelo de Datos

Esta spec no añade tablas ni migraciones, ni locales ni remotas. Los ids del catálogo sí son un contrato persistente: la Spec 13 los guardará en la base de datos.

### Estructura de carpetas

```
app-eventos/
├── minijuegos/                      # Fuente de los juegos (DOM y Canvas). Metro no la empaqueta.
│   ├── README.md                    # Origen (repo y commit de arcade-vault) y guía para añadir juegos
│   ├── tsconfig.json                # lib DOM; incluye ../src/domain/minijuegos/mensajes.ts
│   ├── engine/                      # types.ts, input.ts, loop.ts, palette.ts copiados de arcade-vault
│   ├── serpentina/index.ts          # Sin cambios respecto a arcade-vault
│   ├── caida/index.ts, pieces.ts    # Sin cambios respecto a arcade-vault
│   ├── runtime/
│   │   ├── entradaPuente.ts         # InputController alimentado por mensajes
│   │   └── arrancar.ts              # Monta el canvas, crea el bucle y conecta el puente
│   └── entradas/
│       ├── serpentina.ts            # arrancar(serpentinaGame)
│       └── caida.ts                 # arrancar(caidaGame)
├── scripts/build-minijuegos.mjs     # esbuild → HTML → módulo TS
└── src/
    ├── domain/minijuegos/
    │   ├── catalogo.ts
    │   ├── mensajes.ts
    │   └── estadoPartida.ts
    ├── minijuegos/generado/juegosHtml.ts   # GENERADO. No se edita a mano.
    ├── components/minijuegos/
    │   ├── MinijuegoReto.tsx
    │   └── ControlesTactiles.tsx
    └── screens/MinijuegosDevScreen.tsx     # Solo __DEV__
```

- El `tsconfig.json` raíz excluye `minijuegos/`. Se comprueba con `tsc -p minijuegos` dentro de `npm run minijuegos:build`.
- `eslint.config.js` ignora `src/minijuegos/generado/`.

### Catálogo (`src/domain/minijuegos/catalogo.ts`)

```ts
export type IdMinijuego = 'serpentina' | 'caida';

export type CodigoTecla =
  | 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Space';

export interface ControlMinijuego {
  id: string;                     // único dentro del juego
  etiqueta: string;               // texto o símbolo del botón: '◀', 'Rotar'…
  accesibilidad: string;          // accessibilityLabel en español
  tecla: CodigoTecla;
  zona: 'izquierda' | 'derecha';  // lado de la pantalla
}

export interface MinijuegoMeta {
  id: IdMinijuego;
  titulo: string;
  descripcion: string;
  controles: readonly ControlMinijuego[];
}

export const MINIJUEGOS: readonly MinijuegoMeta[];
export function obtenerMinijuego(id: string): MinijuegoMeta | null;
```

Controles:

- `serpentina`: cruceta a la izquierda con `ArrowUp`, `ArrowDown`, `ArrowLeft` y `ArrowRight`.
- `caida`: `ArrowLeft`, `ArrowDown` (caída suave) y `ArrowRight` a la izquierda; «Rotar» (`ArrowUp`) y «Soltar» (`Space`) a la derecha.

Los ids son estables: no se renombran nunca. Un juego retirado sigue en el tipo `IdMinijuego` hasta que la Spec 13 garantice que ningún reto lo usa.

### Mensajes del puente (`src/domain/minijuegos/mensajes.ts`)

```ts
// React Native → WebView (por injectJavaScript)
export type MensajeHaciaJuego =
  | { tipo: 'tecla'; code: CodigoTecla; pulsada: boolean }
  | { tipo: 'pausa'; pausado: boolean };

// WebView → React Native (por window.ReactNativeWebView.postMessage)
export type MensajeDesdeJuego =
  | { tipo: 'listo' }
  | { tipo: 'hud'; score: number; lives: number | null; level: number }
  | { tipo: 'fin'; finalScore: number }
  | { tipo: 'error'; mensaje: string };

export function parsearMensajeDesdeJuego(datos: string): MensajeDesdeJuego | null;
export function parsearMensajeHaciaJuego(datos: string): MensajeHaciaJuego | null;
export function serializarMensajeHaciaJuego(m: MensajeHaciaJuego): string;
```

- `parsearMensajeDesdeJuego` devuelve `null` si el JSON no es válido, si `tipo` es desconocido o si `score`, `level` o `finalScore` no son enteros ≥ 0.
- `parsearMensajeHaciaJuego` valida en el runtime del HTML lo que llega de React Native. Devuelve `null` si la tecla no pertenece a `CodigoTecla` o si falta `pulsada` o `pausado`.
- El runtime redondea las puntuaciones del juego a enteros ≥ 0 antes de enviarlas. Así el parser nunca descarta un `fin` legítimo.
- El runtime del HTML importa estos tipos desde `src/domain/minijuegos/mensajes.ts`. Hay una sola definición del protocolo.

### Estado de la partida (`src/domain/minijuegos/estadoPartida.ts`)

Reducer puro, sin React Native:

```ts
export type FasePartida =
  | 'cargando' | 'jugando' | 'pausa' | 'fin' | 'error' | 'no_disponible';

export interface EstadoPartida {
  fase: FasePartida;
  ultimoHud: { score: number; lives: number | null; level: number } | null;
  segundosRestantes: number | null;   // null = sin límite
  finalScore: number | null;          // se fija una sola vez
  errorAntesDeEmpezar: boolean;       // decide si se ofrece «Reintentar»
}

export type AccionPartida =
  | { tipo: 'mensaje'; mensaje: MensajeDesdeJuego }
  | { tipo: 'pausar' } | { tipo: 'reanudar' }
  | { tipo: 'tick' }                   // un segundo
  | { tipo: 'error_webview' } | { tipo: 'timeout_carga' };
```

```ts
export function crearEstadoInicial(o: { juegoDisponible: boolean; limiteSegundos?: number }): EstadoPartida;
export function reducirPartida(estado: EstadoPartida, accion: AccionPartida): EstadoPartida;
/** `true` solo en la transición que fija `finalScore`: es cuando se llama a `onGameOver`. */
export function acabaDeTerminar(antes: EstadoPartida, despues: EstadoPartida): boolean;
```

Reglas:

- `crearEstadoInicial` lanza `RangeError` si `limiteSegundos` no es un entero mayor que 0. La Spec 13 valida el valor antes de guardarlo.
- Desde `fin`, `error` y `no_disponible` ninguna acción cambia el estado.
- `tick` solo descuenta en `jugando`. Al llegar a 0 pasa a `fin` con `finalScore = ultimoHud?.score ?? 0`.
- Un `fin` repetido no cambia `finalScore`.
- `timeout_carga` (10 s sin `listo`) pasa a `error` con `errorAntesDeEmpezar = true`.

### Componente (`src/components/minijuegos/MinijuegoReto.tsx`)

```ts
interface ConfiguracionMinijuego {
  limiteSegundos?: number;   // entero > 0; sin valor = sin límite
}

interface MinijuegoRetoProps {
  juegoId: string;           // string, no IdMinijuego: llega de la base de datos
  configuracion?: ConfiguracionMinijuego;
  onGameOver(finalScore: number): void;   // como mucho una vez por montaje
  onHud?(hud: { score: number; lives: number | null; level: number }): void;
  onSalir(): void;
}
```

- Para una partida nueva, el padre vuelve a montar el componente con otra `key`.
- `onSalir` solo avisa. Si salir cuenta como intento lo decide la Spec 13.

### Guía: cómo añadir un juego nuevo al catálogo

1. Copiar `games/<id>/` de arcade-vault a `minijuegos/<id>/`, sin cambios, y anotar el commit en `minijuegos/README.md`.
2. Crear `minijuegos/entradas/<id>.ts` con `arrancar(<id>Game)`.
3. Añadir el id a la lista de juegos de `scripts/build-minijuegos.mjs`.
4. Añadir el id a `IdMinijuego` y su `MinijuegoMeta` con los controles a `MINIJUEGOS`. Usar solo teclas de `CodigoTecla`; si el juego necesita otra, ampliar el tipo.
5. Ejecutar `npm run minijuegos:build` y commitear `juegosHtml.ts`.
6. Ejecutar `npm run test:domain` y probarlo en la pantalla `minijuegos` de desarrollo.

## 4. Plan de Implementación

1. **Catálogo y mensajes.** Crear `catalogo.ts` y `mensajes.ts` en `src/domain/minijuegos/` con `tests/minijuegosCatalogo.test.mjs` y `tests/minijuegosMensajes.test.mjs`.
2. **Estado de la partida.** Crear `estadoPartida.ts` con `tests/minijuegosEstadoPartida.test.mjs`.
3. **Fuente de los juegos.** Copiar el motor, `serpentina` y `caida` a `minijuegos/`. Añadir `minijuegos/README.md` y `minijuegos/tsconfig.json`. Excluir `minijuegos/` del `tsconfig.json` raíz. `npx tsc --noEmit` y `tsc -p minijuegos` pasan.
4. **Runtime.** Crear `runtime/entradaPuente.ts`, con la misma semántica de `isDown`, `wasPressed` y `endStep` que `input.ts` y `liberarTodas()` al pausar. Crear `runtime/arrancar.ts`, que:
   - monta el canvas con `object-fit: contain` e `image-rendering: pixelated`;
   - crea el bucle;
   - expone `window.__minijuego.recibir(json)`;
   - envía `listo`, `hud` y `fin`;
   - captura `window.onerror` como `error`.

   Después, crear `entradas/serpentina.ts` y `entradas/caida.ts`.
5. **Empaquetado.** Instalar esbuild con `npx expo install esbuild -- --save-dev`. Crear `scripts/build-minijuegos.mjs` (IIFE minificado por juego, plantilla HTML, escritura de `juegosHtml.ts` con `JUEGOS_HTML: Record<IdMinijuego, string>`). Exportar una función `generarModulo()` para los tests. Añadir el script `minijuegos:build` y `tests/minijuegosGenerado.test.mjs`, que compara `generarModulo()` con el fichero commiteado.
6. **WebView.** Instalar `npx expo install react-native-webview` (consultar la documentación de Expo 58 según `AGENTS.md`). Crear `MinijuegoReto.tsx`:
   - WebView con `source={{ html }}`;
   - `onMessage` → parser → reducer;
   - `injectJavaScript` para enviar mensajes;
   - temporizador de 1 s;
   - `AppState` → `pausar`;
   - pantallas de carga, pausa (botón «Continuar»), error y «no disponible»;
   - botón «Salir».
7. **Controles.** Crear `ControlesTactiles.tsx`: `Pressable` con `onPressIn` → `pulsada: true` y `onPressOut` → `pulsada: false`, colocados según `zona`, de 48 dp como mínimo y con `accessibilityLabel`. Integrarlos en `MinijuegoReto`.
8. **Pantalla de desarrollo.** Crear `MinijuegosDevScreen.tsx` y la ruta `minijuegos`, visible solo en `__DEV__`. *(Retirada después: los juegos solo se abren desde el reto de un estand escaneado.)* Muestra el catálogo, un campo opcional de límite de tiempo y la última `finalScore`, y vuelve a montar el juego con otra `key`.
9. **Test del componente.** Crear `__tests__/components/MinijuegoReto.test.tsx` con `react-native-webview` simulado.
10. **Documentación.** Actualizar `CLAUDE.md` (carpeta `minijuegos/`, script `minijuegos:build`, pantalla de desarrollo) y el `README.md` si describe la estructura.

## 5. Historias de Usuario

### [US-13b.1] Jugar un minijuego sin conexión (TASK-47)

**Como** asistente, **quiero** jugar el minijuego de un stand en el móvil sin conexión, **para** poder superar el reto aunque no haya red en el recinto.

**Criterios de Aceptación (Definition of Done):**

- [ ] `serpentina` y `caida` arrancan y se juegan hasta el game over en la pantalla `minijuegos` de desarrollo, en Expo Go y en un development build.
- [ ] Con el móvil en modo avión, los dos juegos cargan y se juegan igual.
- [ ] El canvas mantiene la proporción 640×480, centrado y sin deformarse, en vertical y en horizontal.
- [ ] Ningún fichero de `minijuegos/serpentina/`, `minijuegos/caida/` ni `minijuegos/engine/types.ts` difiere del commit de arcade-vault anotado en `minijuegos/README.md`.

### [US-13b.2] Controles táctiles (TASK-47)

**Como** asistente, **quiero** botones en pantalla para controlar el juego, **para** jugar sin teclado.

**Criterios de Aceptación (Definition of Done):**

- [ ] Serpentina muestra una cruceta de 4 botones, y cada uno gira la serpiente en su dirección.
- [ ] Caída muestra ◀, ▼ y ▶ a la izquierda, y «Rotar» y «Soltar» a la derecha.
- [ ] Mantener pulsado ◀ o ▶ en caída mueve la pieza de forma continua, porque `isDown` sigue activo mientras el dedo está apoyado.
- [ ] Al pausar, todas las teclas se liberan: al reanudar ninguna sigue pulsada.
- [ ] Cada botón mide al menos 48 dp y tiene `accessibilityLabel` en español.
- [ ] Con un lector de pantalla, el doble toque sobre un botón (acción `activate`) envía una pulsación y una suelta seguidas.
- [ ] `tests/minijuegosCatalogo.test.mjs` comprueba ids únicos, al menos un control por juego, ids de control únicos dentro de cada juego y que todas las teclas pertenecen a `CodigoTecla`.

### [US-13b.3] Componente común que devuelve la puntuación (TASK-47)

**Como** desarrollador de la Spec 13, **quiero** un componente que reciba el id del juego y su configuración y me devuelva la puntuación final, **para** montar el reto sin saber qué juego se ejecuta.

**Criterios de Aceptación (Definition of Done):**

- [ ] `MinijuegoReto` llama a `onGameOver` exactamente una vez por montaje, aunque el HTML envíe `fin` varias veces.
- [ ] Con `limiteSegundos`, se muestra la cuenta atrás. Al llegar a 0, se llama a `onGameOver` con el `score` del último HUD, o con 0 si no hubo HUD.
- [ ] La cuenta atrás no avanza en pausa.
- [ ] Al pasar la app a segundo plano, el juego se pausa y se muestra «En pausa» con el botón «Continuar».
- [ ] Con un `juegoId` desconocido se muestra «Este reto necesita una versión más reciente de la app» y el botón «Salir». No se monta la WebView ni se llama a `onGameOver`.
- [ ] Si no llega `listo` en 10 s, o la WebView falla antes de empezar, se muestran «Reintentar» y «Salir». Un error después de empezar solo ofrece «Salir».
- [ ] Tras `fin`, el componente no ofrece volver a jugar.
- [ ] La WebView no navega a ninguna URL: `onShouldStartLoadWithRequest` rechaza todo salvo la carga inicial del HTML (`about:blank` o `data:`). `originWhitelist` es `['*']` para que toda petición pase por ese filtro. No se activan ventanas múltiples ni el acceso a ficheros.
- [ ] `tests/minijuegosMensajes.test.mjs` rechaza JSON mal formado, tipos desconocidos y puntuaciones negativas, decimales o no numéricas.
- [ ] `tests/minijuegosEstadoPartida.test.mjs` cubre: `finalScore` fijado una sola vez, fin por tiempo, `tick` ignorado en pausa, estados finales inmutables y `timeout_carga`.
- [ ] `__tests__/components/MinijuegoReto.test.tsx` simula la WebView y comprueba `onGameOver` una sola vez, la pantalla «no disponible» y que un botón táctil inyecta el mensaje `tecla` correcto.

### [US-13b.4] Catálogo ampliable y reproducible (TASK-47)

**Como** desarrollador, **quiero** regenerar el HTML de los juegos desde su fuente y añadir juegos siguiendo una guía, **para** que el catálogo crezca sin tocar la pantalla del reto.

**Criterios de Aceptación (Definition of Done):**

- [ ] `npm run minijuegos:build` ejecuta `tsc -p minijuegos` y regenera `src/minijuegos/generado/juegosHtml.ts`.
- [ ] `tests/minijuegosGenerado.test.mjs` falla si el fichero commiteado no coincide con la salida de `generarModulo()`.
- [ ] `minijuegos/README.md` indica el repositorio y el commit de origen e incluye la guía del apartado 3.
- [ ] `react-native-webview` se añadió con `npx expo install` y esbuild figura en `devDependencies`.
- [ ] `npm run lint`, `npx tsc --noEmit`, `npm run test:domain` y `npm test` pasan.

## 6. Decisiones Tomadas y Descartadas

- **Sí:** `react-native-webview` con el HTML incluido. Reutiliza el código Canvas de arcade-vault sin cambios y funciona en Expo Go.
- **No:** `@shopify/react-native-skia`. Obliga a reescribir el render de cada juego y a mantener una versión distinta de arcade-vault.
- **Sí:** fuente TypeScript en `minijuegos/` + esbuild + módulo generado commiteado. El código se revisa en el PR, el HTML es reproducible y Metro no tiene que tratar ficheros `.html`.
- **No:** subir un `.html` ya compilado. No se puede revisar ni comprobar que coincide con la fuente.
- **No:** HTML como asset de `expo-asset`. Necesita configurar Metro y leer el fichero en tiempo de ejecución; un string es más simple y funciona igual sin conexión.
- **Sí:** carpeta `minijuegos/` con su propio `tsconfig.json` (lib DOM). El código de los juegos usa tipos del navegador que no deben aparecer en el código React Native.
- **Sí:** el protocolo del puente vive en `src/domain/minijuegos/mensajes.ts` y lo importan los dos lados. Hay una sola definición, probada con `node:test`.
- **Sí:** RN → WebView con `injectJavaScript` y WebView → RN con `ReactNativeWebView.postMessage`. Es la vía documentada de `react-native-webview`.
- **Sí:** el límite de tiempo lo lleva el componente (`configuracion.limiteSegundos`). La Spec 13 solo guarda el valor.
- **Sí:** id desconocido → pantalla «no disponible» con «Salir», sin llamar a `onGameOver`. Qué pasa con el sello lo decide la Spec 13.
- **Sí:** sin «Jugar otra vez» dentro del componente. El padre vuelve a montarlo con otra `key`. La regla de intentos (3 intentos, decidido para la Spec 13) vive en un solo sitio.
- **No:** mensaje `reiniciar` en el puente. Volver a montar el componente ya crea una partida nueva.
- **Sí:** «Reintentar» solo si el error llega antes de `listo`. Un error a mitad de partida no debe regalar un intento.
- **Sí:** pausa automática con `AppState` y reanudación manual con «Continuar». Evita perder la partida al recibir una llamada.
- **Sí:** solo serpentina y caída en esta tarea. Es el mínimo del criterio de cierre; los demás siguen la guía.
- **Sí:** «Rotar» de caída envía `ArrowUp`. El juego acepta `ArrowUp` y `KeyX`, y basta una tecla por botón.
- **Sí:** pantalla `minijuegos` solo en `__DEV__`. Permite probar los juegos antes de que exista la pantalla del reto, como la PoC de `nfc`.
- **Sí:** `originWhitelist={['*']}` + `onShouldStartLoadWithRequest` que solo admite `about:blank` y `data:`. Decidido durante la implementación.
- **No:** un `originWhitelist` mínimo. Una URL que no encaja en esa lista no se bloquea: `react-native-webview` la abre fuera de la app con `Linking`. Con `['*']`, toda petición llega al filtro y se rechaza.
- **Sí:** `<WebView<object>>` en `MinijuegoReto`. En `react-native-webview` 14.0.1, `WebView<P = undefined>` tipa sus props como `WebViewProps & P`; con TypeScript 6, `WebViewProps & undefined` es `never` y el componente no admite ninguna prop.
- **Sí:** `parsearMensajeHaciaJuego` en el dominio. El runtime también valida lo que recibe, con el mismo protocolo y sus tests.
- **Sí:** `RangeError` si `limiteSegundos` no es un entero > 0. Un valor inválido es un error de programación de la Spec 13, no un estado de la partida.
- **Sí:** acción accesible `activate` en los botones táctiles. TalkBack y VoiceOver activan con doble toque sin `pressIn`/`pressOut`; sin ella, los controles no funcionarían con lector de pantalla.
- **Sí:** el test del módulo generado normaliza CRLF a `\n`. Con `core.autocrlf=true`, Git deja el fichero con CRLF en Windows y la comparación fallaría.
- **Sí:** `scripts/build-minijuegos.mjs` usa `__dirname` si existe y si no `import.meta.url`. Jest lo transforma a CommonJS con Babel y deja `import.meta.url` en `null`.

## 7. Riesgos Identificados

| Riesgo | Mitigación |
| --- | --- |
| arcade-vault no declara licencia. | Es un repositorio del equipo (`Joseluugc`). Se pide permiso al autor y se anotan origen y commit en `minijuegos/README.md`. |
| `react-native-webview` no está en Expo Go para Expo 58, o cambia su API. | Comprobado en la documentación de Expo 58: está incluido en Expo Go (versión recomendada 14.0.1). |
| Una actualización de `react-native-webview` o de TypeScript cambia el arreglo de tipos `WebView<object>`. | Al actualizar, quitar el parámetro de tipo y comprobar con `npx tsc --noEmit` si ya no hace falta. |
| Rendimiento del canvas en WebView en móviles modestos. | Los dos juegos son de rejilla y a 60 Hz con paso fijo. `MAX_STEPS_PER_FRAME = 5` evita la espiral. Se prueba en un Android de gama baja. |
| Latencia de `injectJavaScript` en los controles. | Un mensaje por pulsación y otro por soltar, sin repetición desde RN. El juego repite con `isDown`. |
| El módulo generado se desactualiza respecto a la fuente. | `tests/minijuegosGenerado.test.mjs` lo comprueba en la CI. |
| La salida de esbuild cambia entre versiones. | esbuild con versión fija en `package-lock.json`. Al actualizarlo, regenerar el módulo en el mismo PR. |
| El asistente manipula la puntuación desde la WebView. | Se acepta en esta spec: el HTML es local y no carga código externo. Si hace falta, la validación en servidor es de la Spec 13. |

## Lo que **no** incluye esta spec

- Modelo de retos, umbral, intentos, RLS, sincronización y flujo NFC → sello (Spec 13).
- Botón «Jugar otra vez» y recuento de intentos (Spec 13).
- Selector de minijuego del EXHIBITOR (TASK-48).
- Glotón, bloque-buster, invasores y rocas.
- Puntuaciones máximas, rankings de juego, sonido o versión Skia.
