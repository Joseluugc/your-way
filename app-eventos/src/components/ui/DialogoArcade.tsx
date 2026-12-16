import { useEffect, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { colores, fuentes, tamanos } from '../../theme';
import { registrarDialogos, type DialogoArcade } from '../../utils/dialogs';
import BotonArcade from './BotonArcade';
import TarjetaArcade from './TarjetaArcade';

/**
 * Pinta los avisos y confirmaciones de `showMessage`/`confirmAction` como una ventana arcade
 * (Spec 18) en lugar del diálogo del sistema. Se monta una vez en la raíz; los avisos que llegan
 * mientras hay uno abierto esperan su turno.
 */
export default function DialogoArcadeHost() {
  const [cola, setCola] = useState<DialogoArcade[]>([]);

  useEffect(() => {
    registrarDialogos((dialogo) => setCola((actual) => [...actual, dialogo]));
    return () => registrarDialogos(null);
  }, []);

  const actual = cola[0];
  const confirmar = actual?.confirmar;
  const cerrar = () => setCola((resto) => resto.slice(1));

  return (
    <Modal visible={actual !== undefined} transparent animationType="fade" onRequestClose={cerrar}>
      <View style={styles.velo}>
        {actual ? (
          <TarjetaArcade borde={confirmar ? colores.peligro : colores.primario} style={styles.ventana}>
            <View accessibilityViewIsModal style={styles.contenido}>
              <Text style={styles.titulo} accessibilityRole="header">
                {actual.titulo}
              </Text>
              <Text style={styles.mensaje}>{actual.mensaje}</Text>
              <View style={styles.botones}>
                {confirmar ? (
                  <>
                    <BotonArcade texto="Cancelar" variante="secundario" onPress={cerrar} style={styles.boton} />
                    <BotonArcade
                      texto={confirmar.texto}
                      variante="peligro"
                      style={styles.boton}
                      onPress={() => {
                        cerrar();
                        confirmar.onConfirm();
                      }}
                    />
                  </>
                ) : (
                  <BotonArcade texto="Aceptar" onPress={cerrar} style={styles.boton} />
                )}
              </View>
            </View>
          </TarjetaArcade>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  velo: { flex: 1, backgroundColor: colores.velo, justifyContent: 'center', padding: 24 },
  ventana: { padding: 20, maxWidth: 480, width: '100%', alignSelf: 'center' },
  contenido: { gap: 14 },
  titulo: { fontFamily: fuentes.pixel, fontSize: tamanos.titulo, color: colores.texto, textAlign: 'center' },
  mensaje: { fontSize: tamanos.cuerpo, lineHeight: 22, color: colores.textoSuave, textAlign: 'center' },
  botones: { flexDirection: 'row', gap: 12, justifyContent: 'center', flexWrap: 'wrap' },
  boton: { flexGrow: 1 },
});
