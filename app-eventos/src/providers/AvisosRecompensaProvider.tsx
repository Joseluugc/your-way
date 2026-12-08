import { useEffect, useReducer, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import AvisoRecompensa from '../components/avisos/AvisoRecompensa';
import {
  COLA_VACIA,
  DURACION_AVISO_MS,
  cerrarAviso,
  encolarAviso,
  type ColaAvisos,
} from '../domain/gamification/colaAvisos';
import type { Recompensa } from '../domain/gamification/recompensas';
import { useGamification } from './GamificationProvider';

type Accion = { tipo: 'encolar'; recompensa: Recompensa } | { tipo: 'cerrar'; id: number };

function reducir(cola: ColaAvisos, accion: Accion): ColaAvisos {
  return accion.tipo === 'encolar' ? encolarAviso(cola, accion.recompensa) : cerrarAviso(cola, accion.id);
}

/**
 * Aviso flotante de sellos, logros e insignias (Spec 17, US-17.5). Escucha `RecompensaConseguida`
 * en el bus de Gamificación y muestra un aviso cada vez, que se cierra solo a los
 * `DURACION_AVISO_MS` o al tocarlo. Va dentro de `GamificationProvider`.
 */
export function AvisosRecompensaProvider({ children }: { children: ReactNode }) {
  const { bus } = useGamification();
  const [cola, despachar] = useReducer(reducir, COLA_VACIA);
  const visible = cola.visible;

  useEffect(
    () =>
      bus.subscribe('RecompensaConseguida', ({ tipo, titulo, detalle }) => {
        despachar({ tipo: 'encolar', recompensa: { tipo, titulo, detalle } });
      }),
    [bus],
  );

  useEffect(() => {
    if (!visible) return;
    const temporizador = setTimeout(() => despachar({ tipo: 'cerrar', id: visible.id }), DURACION_AVISO_MS);
    return () => clearTimeout(temporizador);
  }, [visible]);

  return (
    <View style={styles.raiz}>
      {children}
      {visible ? (
        <AvisoRecompensa key={visible.id} aviso={visible} onCerrar={(id) => despachar({ tipo: 'cerrar', id })} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  raiz: { flex: 1 },
});
