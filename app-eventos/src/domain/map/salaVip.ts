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
