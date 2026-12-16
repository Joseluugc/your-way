import { Alert, Platform } from 'react-native';

// En react-native-web `Alert.alert` no muestra nada, así que en web
// usamos los diálogos del navegador.
const webWindow = globalThis as unknown as {
  alert?: (message: string) => void;
  confirm?: (message: string) => boolean;
};

/** Aviso o confirmación que pinta `DialogoArcadeHost` con la estética de la app (Spec 18). */
export interface DialogoArcade {
  titulo: string;
  mensaje: string;
  /** Solo en confirmaciones: texto del botón que ejecuta `onConfirm`. */
  confirmar?: { texto: string; onConfirm: () => void };
}

let presentar: ((dialogo: DialogoArcade) => void) | null = null;

/** Lo llama `DialogoArcadeHost` al montarse; sin él se usan los diálogos del sistema. */
export function registrarDialogos(fn: ((dialogo: DialogoArcade) => void) | null): void {
  presentar = fn;
}

/** Muestra un aviso informativo en cualquier plataforma. */
export function showMessage(title: string, message: string): void {
  if (presentar) {
    presentar({ titulo: title, mensaje: message });
    return;
  }
  if (Platform.OS === 'web') {
    webWindow.alert?.(`${title}\n\n${message}`);
    return;
  }
  Alert.alert(title, message);
}

/** Pide confirmación y ejecuta `onConfirm` si el usuario acepta. */
export function confirmAction(
  title: string,
  message: string,
  confirmLabel: string,
  onConfirm: () => void,
): void {
  if (presentar) {
    presentar({ titulo: title, mensaje: message, confirmar: { texto: confirmLabel, onConfirm } });
    return;
  }
  if (Platform.OS === 'web') {
    if (webWindow.confirm?.(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancelar', style: 'cancel' },
    { text: confirmLabel, style: 'destructive', onPress: onConfirm },
  ]);
}
