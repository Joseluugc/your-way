import { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View, type AccessibilityActionEvent } from 'react-native';
import type { CodigoTecla, ControlMinijuego } from '../../domain/minijuegos/catalogo';

import { colores, fuentes } from '../../theme';
interface ControlesTactilesProps {
  controles: readonly ControlMinijuego[];
  /** `pulsada = true` al apoyar el dedo y `false` al levantarlo: mantener pulsado = `isDown`. */
  onTecla(code: CodigoTecla, pulsada: boolean): void;
  /** Deshabilitados (cargando, en pausa…) no envían pulsaciones y sueltan las que hubiera. */
  deshabilitado?: boolean;
}

const CRUCETA: readonly CodigoTecla[] = ['ArrowUp', 'ArrowLeft', 'ArrowRight', 'ArrowDown'];

function esCruceta(controles: readonly ControlMinijuego[]): boolean {
  return controles.length === CRUCETA.length && CRUCETA.every((tecla) => controles.some((c) => c.tecla === tecla));
}

/**
 * Botones táctiles de un minijuego (Spec 13b). Se colocan según la `zona` de cada control del
 * catálogo. Si una zona tiene exactamente las cuatro flechas, se dibujan como una cruceta.
 */
export default function ControlesTactiles({ controles, onTecla, deshabilitado = false }: ControlesTactilesProps) {
  const pulsadas = useRef(new Set<CodigoTecla>());
  const onTeclaRef = useRef(onTecla);
  useEffect(() => {
    onTeclaRef.current = onTecla;
  });

  // Al deshabilitarse o desmontarse, ninguna tecla puede quedarse pulsada.
  useEffect(() => {
    const actuales = pulsadas.current;
    const soltarTodas = () => {
      for (const tecla of actuales) onTeclaRef.current(tecla, false);
      actuales.clear();
    };
    if (deshabilitado) soltarTodas();
    return soltarTodas;
  }, [deshabilitado]);

  const pulsar = (tecla: CodigoTecla) => {
    if (deshabilitado || pulsadas.current.has(tecla)) return;
    pulsadas.current.add(tecla);
    onTecla(tecla, true);
  };
  const soltar = (tecla: CodigoTecla) => {
    if (!pulsadas.current.delete(tecla)) return;
    onTecla(tecla, false);
  };

  const zona = (lado: ControlMinijuego['zona']) => {
    const deZona = controles.filter((control) => control.zona === lado);
    const botones = (lista: readonly ControlMinijuego[]) =>
      lista.map((control) => (
        <BotonControl
          key={control.id}
          control={control}
          deshabilitado={deshabilitado}
          onPulsar={pulsar}
          onSoltar={soltar}
        />
      ));

    if (esCruceta(deZona)) {
      const de = (tecla: CodigoTecla) => deZona.filter((control) => control.tecla === tecla);
      return (
        <View style={styles.cruceta}>
          <View style={styles.fila}>{botones(de('ArrowUp'))}</View>
          <View style={styles.fila}>
            {botones(de('ArrowLeft'))}
            <View style={styles.hueco} />
            {botones(de('ArrowRight'))}
          </View>
          <View style={styles.fila}>{botones(de('ArrowDown'))}</View>
        </View>
      );
    }
    return <View style={styles.filaZona}>{botones(deZona)}</View>;
  };

  return (
    <View style={styles.contenedor} testID="minijuego-controles">
      {zona('izquierda')}
      {zona('derecha')}
    </View>
  );
}

interface BotonControlProps {
  control: ControlMinijuego;
  deshabilitado: boolean;
  onPulsar(tecla: CodigoTecla): void;
  onSoltar(tecla: CodigoTecla): void;
}

function BotonControl({ control, deshabilitado, onPulsar, onSoltar }: BotonControlProps) {
  // Un lector de pantalla activa con doble toque (sin pressIn/pressOut): pulsa y suelta.
  const alAccionAccesible = (evento: AccessibilityActionEvent) => {
    if (evento.nativeEvent.actionName !== 'activate') return;
    onPulsar(control.tecla);
    onSoltar(control.tecla);
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={control.accesibilidad}
      accessibilityState={{ disabled: deshabilitado }}
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={alAccionAccesible}
      disabled={deshabilitado}
      onPressIn={() => onPulsar(control.tecla)}
      onPressOut={() => onSoltar(control.tecla)}
      style={({ pressed }) => [styles.boton, pressed && styles.botonPulsado, deshabilitado && styles.botonDeshabilitado]}
      testID={`control-${control.id}`}
    >
      <Text style={styles.textoBoton}>{control.etiqueta}</Text>
    </Pressable>
  );
}

const TAMANO = 64;

const styles = StyleSheet.create({
  contenedor: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 16,
  },
  cruceta: { gap: 4 },
  fila: { flexDirection: 'row', justifyContent: 'center', gap: 4 },
  filaZona: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hueco: { width: TAMANO, height: TAMANO },
  boton: {
    minWidth: TAMANO,
    height: TAMANO,
    paddingHorizontal: 8,
    borderRadius: 2,
    borderWidth: 2,
    borderColor: colores.borde,
    backgroundColor: colores.superficieAlta,
    alignItems: 'center',
    justifyContent: 'center',
  },
  botonPulsado: { backgroundColor: '#00f5ff33' },
  botonDeshabilitado: { opacity: 0.4 },
  textoBoton: { color: colores.texto, fontSize: 15, fontFamily: fuentes.pixel },
});
