/**
 * Tipografía arcade (Spec 18). La fuente pixel (Silkscreen) va solo en títulos, botones,
 * pestañas y etiquetas cortas; Bungee, en números grandes. El texto de cuerpo sigue en la
 * fuente del sistema, por legibilidad. Los nombres son las claves con las que `_layout.tsx`
 * carga las fuentes con `useFonts`.
 */
export const fuentes = {
  pixel: 'Silkscreen_400Regular',
  pixelNegrita: 'Silkscreen_700Bold',
  display: 'Bungee_400Regular',
} as const;

export const tamanos = {
  pequeno: 12,
  cuerpo: 15,
  subtitulo: 17,
  titulo: 20,
  tituloGrande: 26,
  numero: 32,
} as const;
