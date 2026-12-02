import { useNetworkState } from 'expo-network';

/**
 * ¿Hay conexión para operaciones que no se encolan (Spec 09b: unirse, abandonar, finalizar y
 * gestionar miembros)? Mismo criterio que `SyncProvider`: conectado y sin constancia de que
 * Internet no sea accesible.
 */
export function useConexion(): boolean {
  const { isConnected, isInternetReachable } = useNetworkState();
  return isConnected === true && isInternetReachable !== false;
}
