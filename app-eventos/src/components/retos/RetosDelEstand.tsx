import { Pressable, StyleSheet, Text, View } from 'react-native';
import { resumenReto } from '../../domain/retos/expositor';
import { NOMBRE_TIPO_RETO, type RetoStand, type TipoReto } from '../../domain/retos/reto';

import { colores, fuentes } from '../../theme';
const TIPOS: readonly TipoReto[] = ['CUESTIONARIO', 'MINIJUEGO'];

interface RetosDelEstandProps {
  /** Retos activos del estand (como mucho uno por tipo); `null` mientras se cargan. */
  retos: readonly RetoStand[] | null;
  /** Nombre del estand, para las etiquetas accesibles. */
  standName: string;
  puedeEditar: boolean;
  /** Abre el editor del reto de ese tipo («Añadir…» o «Editar»). */
  onEditar(tipo: TipoReto): void;
}

/**
 * Quiz y juego de un estand (Spec 17, US-17.1): una fila por tipo con su resumen y el botón
 * «Añadir quiz»/«Añadir juego» o «Editar». Quitar el reto se hace dentro del editor. Lo usan la
 * ficha del estand del mapa (también al crearlo) y «Mi stand».
 */
export default function RetosDelEstand({ retos, standName, puedeEditar, onEditar }: RetosDelEstandProps) {
  return (
    <View style={styles.lista}>
      {TIPOS.map((tipo) => {
        const nombre = NOMBRE_TIPO_RETO[tipo];
        const reto = retos?.find((r) => r.tipo === tipo) ?? null;
        const accion = reto ? 'Editar' : `Añadir ${nombre.toLowerCase()}`;
        return (
          <View key={tipo} style={styles.fila}>
            <Text style={styles.texto}>
              {nombre}: {retos === null ? 'cargando…' : reto ? resumenReto(reto) : `Sin ${nombre.toLowerCase()}`}
            </Text>
            {puedeEditar && retos !== null ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={reto ? `Editar el ${nombre.toLowerCase()} de ${standName}` : `${accion} a ${standName}`}
                onPress={() => onEditar(tipo)}
                style={styles.boton}
              >
                <Text style={styles.textoBoton}>{accion}</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  lista: { gap: 8, marginTop: 6 },
  fila: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  texto: { color: colores.textoSuave, fontSize: 14, flexShrink: 1 },
  boton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colores.primario,
    backgroundColor: colores.superficie,
  },
  textoBoton: { color: colores.primario, fontSize: 14, fontFamily: fuentes.pixel },
});
