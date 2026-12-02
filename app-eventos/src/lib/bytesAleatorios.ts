import { getRandomBytes } from 'expo-crypto';
import type { BytesAleatorios } from '../domain/eventos/codigoEvento';

/**
 * Bytes aleatorios para los códigos de evento (Spec 09b), con la implementación nativa de
 * `expo-crypto`. Funciona sin conexión. En desarrollo con el depurador, `expo-crypto` recurre a
 * `Math.random`.
 */
export const bytesAleatorios: BytesAleatorios = (cantidad) => getRandomBytes(cantidad);
