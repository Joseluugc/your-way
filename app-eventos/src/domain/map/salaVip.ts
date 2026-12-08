import type { Zone } from './mapTypes.ts';
import { asignarSalaDeStand } from './standZoneAssignment.ts';

/**
 * Salas VIP (Spec 17): no tienen logros ni pegatina NFC. Lógica pura, sin React Native ni Expo.
 */
export function esSalaVip(requiredRole: string | null | undefined): boolean {
  return requiredRole === 'VIP';
}

/** Una sala admite logros y pegatina NFC si no es VIP. */
export function salaAdmiteLogrosYPegatina(requiredRole: string | null | undefined): boolean {
  return !esSalaVip(requiredRole);
}

/**
 * Un estand con ubicación está en una sala VIP del evento (Spec 17): sus logros no cuentan. La sala
 * se calcula con `asignarSalaDeStand`, como al guardarlo.
 */
export function estandEnSalaVip(
  estand: { map_x: number | null; map_y: number | null },
  salas: readonly Zone[],
): boolean {
  if (estand.map_x === null || estand.map_y === null) return false;
  const eventoId = salas[0]?.evento_id;
  if (!eventoId) return false;
  const salaId = asignarSalaDeStand({ evento_id: eventoId, map_x: estand.map_x, map_y: estand.map_y }, salas);
  return esSalaVip(salas.find((sala) => sala.id === salaId)?.required_role);
}
