import { Pressable, StyleSheet, Text } from 'react-native';
import { MENSAJE_SIN_RED_ABANDONAR } from '../domain/eventos/membresia';
import { useMembresia } from '../hooks/useMembresia';
import { useAuth } from '../providers/AuthProvider';
import { confirmAction, showMessage } from '../utils/dialogs';

import { colores } from '../theme';
/**
 * "Abandonar evento" en la cabecera de las pestañas (Spec 09b, US-09b.4). Solo para miembros de
 * un evento; el ADMIN no es miembro y finaliza su evento desde el Resumen. Requiere red.
 */
export default function BotonAbandonarEvento() {
  const { perfil } = useAuth();
  const { abandonar, conectado } = useMembresia();
  const evento = perfil?.evento;
  if (!evento) return null;

  function pulsar() {
    if (!conectado) {
      showMessage('Sin conexión', MENSAJE_SIN_RED_ABANDONAR);
      return;
    }
    confirmAction(
      'Abandonar evento',
      `Saldrás de «${evento?.titulo}». Para volver necesitarás su código o su QR.`,
      'Sí, estoy seguro',
      () => {
        void abandonar().then((mensaje) => {
          if (mensaje) showMessage('Abandonar evento', mensaje);
        });
      },
    );
  }

  return (
    <Pressable
      onPress={pulsar}
      accessibilityRole="button"
      accessibilityLabel="Abandonar evento"
      accessibilityHint="Sales del evento y vuelves a la pantalla para unirte a otro"
      hitSlop={8}
      style={styles.boton}
    >
      <Text style={styles.texto}>Abandonar evento</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  boton: { paddingHorizontal: 8, paddingVertical: 8 },
  texto: { color: colores.peligro, fontSize: 15, fontWeight: '600' },
});
