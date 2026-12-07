/**
 * Datos personales de la cuenta: nombre, apellidos, correo y teléfono. Se piden al registrarse,
 * se cambian en «Perfil» y los ve quien te escanea la pulsera (el correo y el teléfono, solo si
 * compartes tu contacto). TypeScript puro: no depende de React Native ni de Expo.
 */

export const MAX_NOMBRE = 60;
export const MAX_APELLIDOS = 80;

/** «+» opcional y de 9 a 15 cifras (E.164). Es el mismo `CHECK` que `users.telefono` (0020). */
const TELEFONO = /^\+?[0-9]{9,15}$/;

/** Datos que cada persona puede cambiar de su perfil. El correo es el de la cuenta y no se cambia. */
export interface DatosPerfil {
  nombre: string;
  apellidos: string;
  telefono: string;
}

/** Perfil propio tal y como lo devuelve `mi_perfil()`. */
export interface MiPerfil {
  nombre: string;
  apellidos: string | null;
  email: string;
  telefono: string | null;
  /** Si comparte su correo, su teléfono, su empresa y su LinkedIn con quien lo escanea. */
  compartirContacto: boolean;
}

/** Lo implementa `sync/supabasePerfil.ts`. Necesita red: nada se encola. Lanza si falla. */
export interface PerfilRemotePort {
  leer(): Promise<MiPerfil>;
  guardar(datos: DatosPerfil, compartirContacto: boolean): Promise<void>;
}

/** Quita espacios, guiones, puntos y paréntesis: «+34 600-12.34.56» → «+34600123456». */
export function normalizarTelefono(texto: string): string {
  return texto.replace(/[\s\-.()]/g, '');
}

export function esTelefonoValido(texto: string): boolean {
  return TELEFONO.test(normalizarTelefono(texto));
}

/** Devuelve el primer error de los datos personales, o `null` si son válidos. */
export function validarDatosPerfil({ nombre, apellidos, telefono }: DatosPerfil): string | null {
  const nombreLimpio = nombre.trim();
  if (nombreLimpio.length === 0) return 'Escribe tu nombre';
  if (nombreLimpio.length > MAX_NOMBRE) return `El nombre no puede tener más de ${MAX_NOMBRE} caracteres`;
  const apellidosLimpios = apellidos.trim();
  if (apellidosLimpios.length === 0) return 'Escribe tus apellidos';
  if (apellidosLimpios.length > MAX_APELLIDOS) {
    return `Los apellidos no pueden tener más de ${MAX_APELLIDOS} caracteres`;
  }
  if (!esTelefonoValido(telefono)) return 'Escribe un teléfono válido, de 9 a 15 cifras';
  return null;
}

/** Datos listos para enviar: recortados y con el teléfono normalizado. */
export function limpiarDatosPerfil({ nombre, apellidos, telefono }: DatosPerfil): DatosPerfil {
  return { nombre: nombre.trim(), apellidos: apellidos.trim(), telefono: normalizarTelefono(telefono) };
}

/** «Nombre Apellidos», sin espacios de más; `null` si no hay ninguno de los dos. */
export function nombreCompleto(nombre: string | null, apellidos: string | null): string | null {
  const completo = [nombre, apellidos]
    .map((parte) => parte?.trim() ?? '')
    .filter((parte) => parte.length > 0)
    .join(' ');
  return completo.length > 0 ? completo : null;
}
