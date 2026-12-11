/**
 * Condiciones SQL de los logros VIP (Spec 17): las salas VIP no tienen logros, ni los de la sala ni
 * los de un estand situado en ella (`stands.zone_id`).
 */

/** El estand `s` del logro (si lo tiene) no está en una sala VIP. Necesita el alias `s`. */
export const ESTAND_FUERA_DE_SALA_VIP = `NOT EXISTS (
           SELECT 1 FROM zones sz WHERE sz.id = s.zone_id AND sz.required_role = 'VIP')`;
