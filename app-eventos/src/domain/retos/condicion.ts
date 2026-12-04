/**
 * Texto de la condición del reto para el asistente (Spec 13, US-13.3): qué tiene que hacer para
 * superarlo. Lógica pura, sin React Native.
 */
import { obtenerMinijuego } from '../minijuegos/catalogo.ts';
import type { RetoStand } from './reto.ts';

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export function condicionReto(reto: RetoStand): string {
  if (reto.tipo === 'CUESTIONARIO') {
    const total = reto.preguntas.length;
    const base =
      `Cuestionario de ${plural(total, 'pregunta', 'preguntas')}: ` +
      `acierta al menos ${reto.aciertosMinimos}`;
    return reto.segundosPorPregunta === null
      ? `${base}.`
      : `${base}. Tienes ${reto.segundosPorPregunta} s por pregunta.`;
  }
  const titulo = obtenerMinijuego(reto.minijuegoId)?.titulo ?? 'minijuego no disponible';
  const base = `Minijuego ${titulo}: consigue al menos ${plural(reto.puntuacionMinima, 'punto', 'puntos')}`;
  return reto.limiteSegundos === null ? `${base}.` : `${base} en ${reto.limiteSegundos} s.`;
}
