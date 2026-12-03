export interface EventoEnPreparacion {
  abierto_at: string | null;
}

export function estaEnPreparacion(evento: EventoEnPreparacion): boolean {
  return evento.abierto_at === null;
}
