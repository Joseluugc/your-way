import { desbloquearLogrosDeSala } from './logrosConseguidos.ts';
import type {
  ClockPort,
  EventBusPort,
  GamificationRepositoryPort,
  IdGeneratorPort,
  RandomPort,
} from './ports.ts';

/** Dependencias que el módulo necesita; las construye la capa de composición (provider). */
export interface GamificationModuleDeps {
  bus: EventBusPort;
  repository: GamificationRepositoryPort;
  clock: ClockPort;
  random: RandomPort;
  ids: IdGeneratorPort;
}

/** Desuscribe todos los handlers que registró el módulo. Idempotente. */
export type UnregisterGamificationModule = () => void;

/**
 * Suscribe los casos de uso del módulo a los eventos de entrada del bus. Cada historia añade
 * aquí sus suscripciones:
 * - `ZoneEntryRegistered` (Spec 12, US-12.5): logros de la sala en la que se entra.
 */
export function registerGamificationModule(
  deps: GamificationModuleDeps,
): UnregisterGamificationModule {
  const subscriptions: (() => void)[] = [
    deps.bus.subscribe('ZoneEntryRegistered', async (entrada) => {
      await desbloquearLogrosDeSala(deps, entrada);
    }),
  ];

  return () => {
    while (subscriptions.length > 0) {
      subscriptions.pop()?.();
    }
  };
}
