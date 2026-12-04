/**
 * Expositor de un stand (Spec 13, TASK-46): es `stands.owner_id`. Un stand tiene como mucho un
 * expositor; un expositor puede tener varios stands. Lo asigna el STAFF del evento o el ADMIN
 * organizador eligiendo entre los miembros `EXHIBITOR` del evento (la lista requiere red).
 */
import type { MiembroEvento } from '../eventos/membresia.ts';
import type { Stand } from '../map/mapTypes';
import { obtenerMinijuego } from '../minijuegos/catalogo.ts';
import type { RetoStand } from './reto.ts';

/** Miembros `EXHIBITOR` del evento, por nombre. */
export function expositoresDelEvento(miembros: readonly MiembroEvento[]): MiembroEvento[] {
  return miembros
    .filter((miembro) => miembro.rol === 'EXHIBITOR')
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

/** Stands activos del evento cuyo expositor es `userId`, por nombre. */
export function standsDelExpositor(stands: readonly Stand[], userId: string): Stand[] {
  return stands
    .filter((stand) => stand.owner_id === userId && !stand.deleted_at)
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/** Resumen del reto de un stand para listas y fichas («Sin reto» si no tiene). */
export function resumenReto(reto: RetoStand | null): string {
  if (reto === null) return 'Sin reto';
  if (reto.tipo === 'CUESTIONARIO') {
    const preguntas = reto.preguntas.length;
    const partes = [
      `Cuestionario: ${preguntas} ${preguntas === 1 ? 'pregunta' : 'preguntas'}`,
      `mínimo ${reto.aciertosMinimos} ${reto.aciertosMinimos === 1 ? 'acierto' : 'aciertos'}`,
    ];
    if (reto.segundosPorPregunta !== null) partes.push(`${reto.segundosPorPregunta} s por pregunta`);
    return partes.join(' · ');
  }
  const titulo = obtenerMinijuego(reto.minijuegoId)?.titulo ?? 'Juego no disponible';
  const partes = [`Minijuego: ${titulo}`, `mínimo ${reto.puntuacionMinima} puntos`];
  if (reto.limiteSegundos !== null) partes.push(`${reto.limiteSegundos} s`);
  return partes.join(' · ');
}
