# Spec 18: Estética arcade neón y movimiento

**Estado:** implementada; pendiente de validar en dispositivo.

## Descripción

La app pasa a una estética retro arcade con neón, inspirada en el tema ARCADE de hallmark:
- fondo berenjena oscuro de tipo CRT;
- acentos cian, magenta, verde ácido y brasa;
- fuentes pixel;
- bordes con sombra dura.

Las animaciones siguen dos fuentes:
- las reglas de la skill `common-mobile-animation`;
- las pautas de movimiento de Apple: muelles físicos, interrumpibles y breves.

No cambia ninguna funcionalidad, texto, ruta ni dato.

## Criterios de aceptación

1. **Contraste.** Todos los colores salen de `src/theme`, y las pantallas no usan colores en hex sueltos, salvo en dos casos:
   - el blanco del texto sobre la paleta de ocupación;
   - los minijuegos, que tienen estilo propio.

   La paleta cumple WCAG 2.1 AA:
   - texto: 4,5:1;
   - texto grande, iconos y bordes de control: 3:1.

   Lo comprueban `tests/temaContraste.test.mjs` y las auditorías de Jest, que usan el fondo del tema como fondo por defecto.
2. **Fuentes.** Silkscreen va solo en títulos, botones, pestañas y etiquetas cortas, y Bungee en el logotipo. El texto de cuerpo sigue en la fuente del sistema. Si las fuentes no cargan, la app sigue con la del sistema.
3. **Duración de las animaciones.** Ninguna pasa de 600 ms:
   - corta, de 100 a 150 ms: pulsar;
   - media, de 250 a 350 ms: entradas y avisos;
   - larga, de 400 a 600 ms: progreso.

   Ninguna usa easing lineal.
4. **Propiedades animadas.** Solo se animan `transform` y `opacity`, con `useNativeDriver`. La barra de progreso usa `scaleX`, no `width`.
5. **«Reducir movimiento».** Con este ajuste del sistema activado, no hay muelles, desplazamientos, «pops» ni sacudidas, solo fundidos cortos.
6. **Gestos.** Los gestos son interrumpibles. Por ejemplo, el aviso flotante sigue al dedo y vuelve a su sitio si se suelta antes de llegar al umbral.
7. **Estado sin depender del movimiento.** Todo estado se dice también con texto, icono o color, no solo con movimiento.

## Implementación

- **`src/theme/`**
  - `colores.ts`: tokens semánticos.
  - `tipografia.ts`: fuentes y tamaños.
  - `pixel.ts`: `bordePixel` y `lineaNeon`.
- **`src/lib/movimiento.ts`** y **`movimientoConstantes.ts`**: `DURACION`, `MUELLE`, `MUELLE_VIVO`, `useReducirMovimiento`, `animarMuelle` y `animarTiempo`.
- **`src/components/ui/`**
  - `BotonArcade`: muelle de escala a 0,96 y toque háptico.
  - `TarjetaArcade`.
  - `EntradaAnimada`: fundido y subida de 8 px, escalonada.
  - `usePop`: «pop» y sacudida.
- **`_layout.tsx`**: carga las fuentes con `useFonts` y aplica el tema de navegación oscuro. La barra de pestañas lleva una línea neón.
- **Pasaporte**
  - La barra se rellena con un muelle.
  - Los sellos y los logros entran escalonados.
  - Un logro conseguido hace menos de un minuto hace un «pop».
- **Escáner**: el resultado entra con un muelle, y el quiz y el juego tienen botones de colores distintos.
- **Reto**
  - Al revisar una respuesta, la correcta hace un «pop» y la fallada una sacudida.
  - «¡Reto superado!» se celebra con un «pop».
- **Aviso flotante**: el contorno neón cambia según el tipo, entra con un muelle vivo y se cierra deslizándolo hacia abajo.
