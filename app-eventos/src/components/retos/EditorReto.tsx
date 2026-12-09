import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  anadirOpcion,
  anadirPregunta,
  borradorDesdeReto,
  cambiarPregunta,
  puedeAnadirPregunta,
  quitarOpcion,
  quitarPregunta,
  retoDesdeBorrador,
  type BorradorReto,
} from '../../domain/retos/borrador';
import { LIMITES_RETO, RetoError, validarReto, type RetoStand, type TipoReto } from '../../domain/retos/reto';
import type { UUID } from '../../domain/map/mapTypes';
import { MINIJUEGOS } from '../../domain/minijuegos/catalogo';
import { cryptoIds } from '../../lib/systemAdapters';

import { colores, fuentes } from '../../theme';
interface EditorRetoProps {
  standId: UUID;
  /** Tipo del reto (Spec 17): cada estand tiene como mucho un quiz y un juego. */
  tipo: TipoReto;
  /** Reto actual del stand de ese tipo, o `null` para crear uno. */
  reto: RetoStand | null;
  /** Guarda el reto ya validado. Si lanza, se muestra el mensaje del error. */
  onGuardar(reto: RetoStand): Promise<void>;
  /** Quita el reto actual. Si lanza, se muestra el mensaje del error. */
  onQuitar(): Promise<void>;
  onCancelar(): void;
}

/**
 * Formulario del reto de un stand (Spec 13, TASK-48): cuestionario de 1 a 10 preguntas con 2 a 4
 * opciones, o un minijuego del catálogo con su puntuación mínima. El tipo lo fija quien lo abre
 * («Añadir quiz» o «Añadir juego», Spec 17). Los errores de `validarReto` se muestran con su
 * texto. No guarda: lo hace quien lo usa (`EditorRetoModal`).
 */
export default function EditorReto({ standId, tipo, reto, onGuardar, onQuitar, onCancelar }: EditorRetoProps) {
  const [borrador, setBorrador] = useState<BorradorReto>(() => borradorDesdeReto(reto, standId, tipo));
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [confirmandoQuitar, setConfirmandoQuitar] = useState(false);

  const cambiar = (cambio: (actual: BorradorReto) => BorradorReto) => {
    setBorrador(cambio);
    setError(null);
  };

  const guardar = async () => {
    const nuevo = retoDesdeBorrador(borrador, borrador.id ?? cryptoIds.uuid());
    try {
      validarReto(nuevo);
    } catch (validacion: unknown) {
      setError(validacion instanceof RetoError ? validacion.message : 'El reto no es válido.');
      return;
    }
    await ejecutar(() => onGuardar(nuevo), 'No se pudo guardar el reto.');
  };

  const quitar = async () => {
    setConfirmandoQuitar(false);
    await ejecutar(onQuitar, 'No se pudo quitar el reto.');
  };

  const ejecutar = async (accion: () => Promise<void>, mensaje: string) => {
    setOcupado(true);
    setError(null);
    try {
      await accion();
    } catch (fallo: unknown) {
      setError(fallo instanceof Error ? fallo.message : mensaje);
    } finally {
      setOcupado(false);
    }
  };

  return (
    <View style={styles.editor}>
      <Text style={styles.titulo}>
        {reto ? 'Editar' : 'Nuevo'} {borrador.tipo === 'CUESTIONARIO' ? 'quiz' : 'juego'}
      </Text>

      {borrador.tipo === 'CUESTIONARIO' ? (
        <Cuestionario borrador={borrador} cambiar={cambiar} />
      ) : (
        <Minijuego borrador={borrador} cambiar={cambiar} />
      )}

      {error ? (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <View style={styles.fila}>
        <Boton
          etiqueta={ocupado ? 'Guardando…' : 'Guardar reto'}
          principal
          deshabilitado={ocupado}
          onPress={() => void guardar()}
        />
        <Boton etiqueta="Cancelar" deshabilitado={ocupado} onPress={onCancelar} />
        {reto && !confirmandoQuitar ? (
          <Boton etiqueta={borrador.tipo === 'CUESTIONARIO' ? 'Quitar quiz' : 'Quitar juego'} deshabilitado={ocupado} onPress={() => setConfirmandoQuitar(true)} />
        ) : null}
      </View>
      {confirmandoQuitar ? (
        <View style={styles.confirmacion}>
          <Text style={styles.texto}>
            Si el stand no tiene otro reto, se sellará sin reto. Los intentos ya hechos se conservan.
          </Text>
          <View style={styles.fila}>
            <Boton etiqueta="Sí, quitar el reto" peligro deshabilitado={ocupado} onPress={() => void quitar()} />
            <Boton etiqueta="No quitar" deshabilitado={ocupado} onPress={() => setConfirmandoQuitar(false)} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

interface SeccionProps {
  borrador: BorradorReto;
  cambiar(cambio: (actual: BorradorReto) => BorradorReto): void;
}

function Cuestionario({ borrador, cambiar }: SeccionProps) {
  return (
    <View style={styles.seccion}>
      {borrador.preguntas.map((pregunta, indice) => {
        const numero = indice + 1;
        return (
          <View key={indice} style={styles.pregunta}>
            <Text style={styles.subtitulo}>Pregunta {numero}</Text>
            <TextInput
              accessibilityLabel={`Enunciado de la pregunta ${numero}`}
              maxLength={LIMITES_RETO.enunciadoMax}
              multiline
              onChangeText={(enunciado) => cambiar((b) => cambiarPregunta(b, indice, (p) => ({ ...p, enunciado })))}
              placeholder="Enunciado"
              placeholderTextColor={colores.textoSuave}
              style={styles.campo}
              value={pregunta.enunciado}
            />
            {pregunta.opciones.map((opcion, o) => {
              const letra = String.fromCharCode(65 + o);
              const correcta = pregunta.correcta === o;
              return (
                <View key={o} style={styles.opcionFila}>
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityLabel={`Marcar la opción ${letra} de la pregunta ${numero} como correcta`}
                    accessibilityState={{ checked: correcta }}
                    onPress={() => cambiar((b) => cambiarPregunta(b, indice, (p) => ({ ...p, correcta: o })))}
                    style={[styles.marca, correcta && styles.marcaElegida]}
                  >
                    <Text style={[styles.textoMarca, correcta && styles.textoElegido]}>{correcta ? '✓' : letra}</Text>
                  </Pressable>
                  <TextInput
                    accessibilityLabel={`Opción ${letra} de la pregunta ${numero}`}
                    maxLength={LIMITES_RETO.opcionMax}
                    onChangeText={(texto) =>
                      cambiar((b) =>
                        cambiarPregunta(b, indice, (p) => ({
                          ...p,
                          opciones: p.opciones.map((actual, i) => (i === o ? texto : actual)),
                        })),
                      )
                    }
                    placeholder={`Opción ${letra}`}
                    placeholderTextColor={colores.textoSuave}
                    style={[styles.campo, styles.campoOpcion]}
                    value={opcion}
                  />
                  {pregunta.opciones.length > LIMITES_RETO.opcionesMin ? (
                    <Boton
                      etiqueta="Quitar"
                      accesibilidad={`Quitar la opción ${letra} de la pregunta ${numero}`}
                      onPress={() => cambiar((b) => cambiarPregunta(b, indice, (p) => quitarOpcion(p, o)))}
                    />
                  ) : null}
                </View>
              );
            })}
            <View style={styles.fila}>
              {pregunta.opciones.length < LIMITES_RETO.opcionesMax ? (
                <Boton
                  etiqueta="Añadir opción"
                  accesibilidad={`Añadir una opción a la pregunta ${numero}`}
                  onPress={() => cambiar((b) => cambiarPregunta(b, indice, anadirOpcion))}
                />
              ) : null}
              {borrador.preguntas.length > LIMITES_RETO.preguntasMin ? (
                <Boton
                  etiqueta="Quitar pregunta"
                  accesibilidad={`Quitar la pregunta ${numero}`}
                  onPress={() => cambiar((b) => quitarPregunta(b, indice))}
                />
              ) : null}
            </View>
          </View>
        );
      })}
      {puedeAnadirPregunta(borrador) ? (
        <Boton etiqueta="Añadir pregunta" onPress={() => cambiar(anadirPregunta)} />
      ) : null}
      <CampoNumero
        etiqueta={`Aciertos mínimos (de 1 a ${borrador.preguntas.length})`}
        valor={borrador.aciertosMinimos}
        onCambiar={(aciertosMinimos) => cambiar((b) => ({ ...b, aciertosMinimos }))}
      />
      <CampoNumero
        etiqueta={`Segundos por pregunta (${LIMITES_RETO.segundosPorPreguntaMin}–${LIMITES_RETO.segundosPorPreguntaMax}, vacío: sin límite)`}
        valor={borrador.segundosPorPregunta}
        onCambiar={(segundosPorPregunta) => cambiar((b) => ({ ...b, segundosPorPregunta }))}
      />
    </View>
  );
}

function Minijuego({ borrador, cambiar }: SeccionProps) {
  return (
    <View style={styles.seccion}>
      <View accessibilityRole="radiogroup" accessibilityLabel="Minijuego" style={styles.seccion}>
        {MINIJUEGOS.map((juego) => (
          <Opcion
            key={juego.id}
            nombre={juego.titulo}
            detalle={juego.descripcion}
            elegida={borrador.minijuegoId === juego.id}
            onPress={() => cambiar((b) => ({ ...b, minijuegoId: juego.id }))}
          />
        ))}
      </View>
      <CampoNumero
        etiqueta="Puntuación mínima"
        valor={borrador.puntuacionMinima}
        onCambiar={(puntuacionMinima) => cambiar((b) => ({ ...b, puntuacionMinima }))}
      />
      <CampoNumero
        etiqueta={`Límite de tiempo en segundos (${LIMITES_RETO.limiteSegundosMin}–${LIMITES_RETO.limiteSegundosMax}, vacío: sin límite)`}
        valor={borrador.limiteSegundos}
        onCambiar={(limiteSegundos) => cambiar((b) => ({ ...b, limiteSegundos }))}
      />
    </View>
  );
}

function CampoNumero({ etiqueta, valor, onCambiar }: { etiqueta: string; valor: string; onCambiar(valor: string): void }) {
  return (
    <View style={styles.campoNumero}>
      <Text style={styles.texto}>{etiqueta}</Text>
      <TextInput
        accessibilityLabel={etiqueta}
        inputMode="numeric"
        keyboardType="number-pad"
        maxLength={10}
        onChangeText={onCambiar}
        style={styles.campo}
        value={valor}
      />
    </View>
  );
}

function Opcion({
  nombre,
  detalle,
  elegida,
  onPress,
}: {
  nombre: string;
  detalle?: string;
  elegida: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={nombre}
      accessibilityHint={detalle}
      accessibilityState={{ checked: elegida }}
      onPress={onPress}
      style={[styles.opcion, elegida && styles.opcionElegida]}
    >
      <Text style={[styles.texto, elegida && styles.textoElegido]}>
        {elegida ? '● ' : '○ '}
        {nombre}
      </Text>
      {detalle ? <Text style={styles.detalle}>{detalle}</Text> : null}
    </Pressable>
  );
}

function Boton({
  etiqueta,
  accesibilidad,
  principal,
  peligro,
  deshabilitado,
  onPress,
}: {
  etiqueta: string;
  accesibilidad?: string;
  principal?: boolean;
  peligro?: boolean;
  deshabilitado?: boolean;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accesibilidad ?? etiqueta}
      accessibilityState={{ disabled: Boolean(deshabilitado) }}
      disabled={deshabilitado}
      onPress={onPress}
      style={[styles.boton, principal && styles.botonPrincipal, peligro && styles.botonPeligro]}
    >
      <Text style={[styles.textoBoton, (principal || peligro) && styles.textoBotonRelleno]}>{etiqueta}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  editor: { gap: 12 },
  titulo: { color: colores.texto, fontSize: 18, fontFamily: fuentes.pixel },
  subtitulo: { color: colores.texto, fontSize: 16, fontWeight: '600' },
  seccion: { gap: 8 },
  pregunta: {
    gap: 8,
    padding: 12,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colores.bordeControl,
    backgroundColor: colores.superficie,
  },
  fila: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  opcionFila: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  campo: {
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colores.bordeControl,
    backgroundColor: colores.superficie,
    color: colores.texto,
    fontSize: 15,
  },
  campoOpcion: { flex: 1 },
  campoNumero: { gap: 4 },
  marca: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colores.bordeControl,
    backgroundColor: colores.superficie,
  },
  marcaElegida: { borderColor: colores.primario, backgroundColor: colores.superficieAlta },
  textoMarca: { color: colores.texto, fontSize: 15, fontWeight: '600' },
  opcion: {
    minHeight: 44,
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colores.bordeControl,
    backgroundColor: colores.superficie,
  },
  opcionElegida: { borderColor: colores.primario, backgroundColor: colores.superficieAlta },
  texto: { color: colores.texto, fontSize: 15 },
  detalle: { color: colores.textoSuave, fontSize: 13 },
  textoElegido: { color: colores.primario, fontWeight: '600' },
  error: { color: colores.peligro, fontSize: 15 },
  confirmacion: { gap: 8, padding: 12, borderRadius: 2, backgroundColor: colores.superficieAlta },
  boton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colores.primario,
    backgroundColor: colores.superficie,
  },
  botonPrincipal: { backgroundColor: colores.primario },
  botonPeligro: { backgroundColor: colores.peligro, borderColor: colores.peligro },
  textoBoton: { color: colores.primario, fontSize: 15, fontFamily: fuentes.pixel },
  textoBotonRelleno: { color: colores.sobreNeon, fontFamily: fuentes.pixel },
});
