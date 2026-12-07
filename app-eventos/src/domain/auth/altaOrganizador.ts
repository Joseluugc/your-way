/**
 * Alta de organizadores (decisión del equipo, 2026-12-07): no hay autoservicio. Quien quiera
 * organizar crea su cuenta normal en la app (`USER`) y escribe a este correo desde el mismo
 * email; el equipo le pone `users.role = 'ADMIN'` en Supabase (procedimiento en
 * `supabase/README.md`).
 */
export const CORREO_ALTA_ORGANIZADORES = 'i32gacoj@uco.es';

/** Enlace `mailto:` con asunto y cuerpo que incluyen el email de la cuenta que hay que promover. */
export function enlaceAltaOrganizador(emailCuenta: string | null): string {
  const asunto = 'Quiero organizar eventos con Your Way';
  const cuenta = emailCuenta?.trim() ? emailCuenta.trim() : '(escribe aquí el email de tu cuenta)';
  const cuerpo =
    `Hola, me gustaría organizar eventos con Your Way.\n\n` +
    `Email de mi cuenta en la app: ${cuenta}\n` +
    `Organización: \n` +
    `Evento que quiero organizar: \n`;
  return `mailto:${CORREO_ALTA_ORGANIZADORES}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`;
}
