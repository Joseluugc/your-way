/**
 * Recompensas que se anuncian con el aviso flotante (Spec 17, US-17.5): un sello nuevo, cada
 * logro conseguido con él y cada nivel nuevo de «Crítico de stands». Lógica pura, sin React
 * Native ni Expo. La vibración sigue yendo por `HapticFeedbackRequested`.
 */
import { NOMBRE_NIVEL_CRITICO, type NivelCritico } from './criticoStands.ts';
import type { TipoRecompensa } from './events.ts';
import type { EventAchievement } from './logrosEvento.ts';
import type { ClockPort, EventBusPort } from './ports.ts';

export interface Recompensa {
  tipo: TipoRecompensa;
  titulo: string;
  detalle: string;
}

export const TITULO_RECOMPENSA: Readonly<Record<TipoRecompensa, string>> = {
  SELLO: 'Sello conseguido',
  LOGRO: 'Logro desbloqueado',
  INSIGNIA: 'Insignia mejorada',
};

/** Un aviso por logro, en orden (logros de sala o reconciliados, sin sello). */
export function recompensasDeLogros(logros: readonly Pick<EventAchievement, 'nombre'>[]): Recompensa[] {
  return logros.map((logro): Recompensa => ({ tipo: 'LOGRO', titulo: TITULO_RECOMPENSA.LOGRO, detalle: logro.nombre }));
}

/** Sello nuevo de un estand y, después, los logros conseguidos con él, en orden. */
export function recompensasDeSello(
  stand: { name: string },
  logros: readonly Pick<EventAchievement, 'nombre'>[],
): Recompensa[] {
  return [
    { tipo: 'SELLO', titulo: TITULO_RECOMPENSA.SELLO, detalle: stand.name },
    ...logros.map((logro): Recompensa => ({ tipo: 'LOGRO', titulo: TITULO_RECOMPENSA.LOGRO, detalle: logro.nombre })),
  ];
}

/** Nivel nuevo de la insignia «Crítico de stands». */
export function recompensaDeNivelCritico(nivel: NivelCritico): Recompensa {
  return {
    tipo: 'INSIGNIA',
    titulo: TITULO_RECOMPENSA.INSIGNIA,
    detalle: `Crítico de stands: ${NOMBRE_NIVEL_CRITICO[nivel]}`,
  };
}

/** Publica un `RecompensaConseguida` por recompensa, en orden. */
export function anunciarRecompensas(
  bus: Pick<EventBusPort, 'publish'>,
  clock: ClockPort,
  recompensas: readonly Recompensa[],
): void {
  const at = clock.now().toISOString();
  for (const recompensa of recompensas) {
    bus.publish('RecompensaConseguida', { v: 1, ...recompensa, at });
  }
}
