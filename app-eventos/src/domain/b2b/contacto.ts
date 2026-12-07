/**
 * Datos de contacto de un lead (Spec 15, US-15.5). TypeScript puro: no depende de React Native
 * ni de Expo.
 *
 * El LinkedIn llega de otra persona (`contactos_de_mis_leads`): solo se abre como enlace si es
 * una URL `https://` de `linkedin.com` (o un subdominio) de 255 caracteres como máximo. Si no, la
 * app lo muestra como texto y nunca lo abre.
 */

import { nombreCompleto } from '../auth/perfilUsuario.ts';

export const MAX_LINKEDIN_URL = 255;

/**
 * Host `linkedin.com` o subdominio, seguido del final, de una ruta, una consulta o un fragmento.
 * No admite credenciales (`https://linkedin.com@otro.com`), puertos ni espacios. Se usa una
 * expresión regular en lugar de `URL` porque el `URL` de React Native no implementa `hostname`.
 */
const LINKEDIN_URL = /^https:\/\/([a-z0-9-]+\.)*linkedin\.com([/?#][^\s]*)?$/i;

/** ¿Se puede abrir esta URL como enlace a LinkedIn? */
export function esLinkedinValido(url: string | null | undefined): url is string {
  if (!url) return false;
  const limpia = url.trim();
  return limpia.length > 0 && limpia.length <= MAX_LINKEDIN_URL && LINKEDIN_URL.test(limpia);
}

/** Contacto tal y como se muestra en la lista y en su ficha. */
export interface VistaContacto {
  /** Nombre y apellidos; `null` mientras sus datos no se hayan descargado. */
  nombre: string | null;
  /** Por separado, para la ficha. */
  soloNombre: string | null;
  apellidos: string | null;
  empresa: string | null;
  /** Solo si la persona comparte su contacto. */
  email: string | null;
  telefono: string | null;
  /** URL que se puede abrir fuera de la app, o `null`. */
  linkedinEnlace: string | null;
  /** LinkedIn que no cumple la validación: se muestra como texto. */
  linkedinTexto: string | null;
  /** Sus datos llegarán al sincronizar. */
  pendienteDeDatos: boolean;
}

function limpiar(valor: string | null): string | null {
  const limpio = valor?.trim();
  return limpio ? limpio : null;
}

/** Prepara un contacto para la lista: recorta espacios y decide si el LinkedIn es un enlace. */
export function vistaContacto(datos: {
  nombre: string | null;
  apellidos: string | null;
  empresa: string | null;
  linkedinUrl: string | null;
  email: string | null;
  telefono: string | null;
}): VistaContacto {
  const nombre = limpiar(datos.nombre);
  const apellidos = limpiar(datos.apellidos);
  const linkedin = limpiar(datos.linkedinUrl);
  const enlace = esLinkedinValido(linkedin);
  return {
    nombre: nombre === null ? null : nombreCompleto(nombre, apellidos),
    soloNombre: nombre,
    apellidos,
    empresa: limpiar(datos.empresa),
    email: limpiar(datos.email),
    telefono: limpiar(datos.telefono),
    linkedinEnlace: enlace ? linkedin : null,
    linkedinTexto: enlace ? null : linkedin,
    pendienteDeDatos: nombre === null,
  };
}
