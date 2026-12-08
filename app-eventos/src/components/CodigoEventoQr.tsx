import { StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { crearContenidoQr } from '../domain/eventos/codigoEvento';

import { colores, fuentes } from '../theme';
interface Props {
  /** "QR para asistentes" o "QR para staff". */
  titulo: string;
  codigo: string;
}

/**
 * QR para unirse a un evento (Spec 09b, US-09b.1): `your-way://unirse?codigo=<código>`, con el
 * código en texto debajo para escribirlo a mano en "Unirse a un evento" si el QR no se lee.
 */
export default function CodigoEventoQr({ titulo, codigo }: Props) {
  return (
    <View style={styles.tarjeta}>
      <Text style={styles.titulo} accessibilityRole="header">
        {titulo}
      </Text>
      <View
        style={styles.qr}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`${titulo}. Código ${codigo.split('').join(' ')}`}
      >
        <QRCode value={crearContenidoQr(codigo)} size={180} ecl="M" />
      </View>
      <Text style={styles.ayuda}>¿No se lee el QR? Escribe este código:</Text>
      <Text style={styles.codigo} selectable>
        {codigo}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tarjeta: { flex: 1, minWidth: 220, alignItems: 'center', backgroundColor: colores.superficie, borderRadius: 8, padding: 16, borderWidth: 1, borderColor: colores.borde },
  titulo: { fontSize: 15, fontFamily: fuentes.pixel, color: colores.texto, marginBottom: 12 },
  qr: { padding: 8, backgroundColor: colores.superficie },
  ayuda: { marginTop: 12, fontSize: 13, color: colores.textoSuave, textAlign: 'center' },
  codigo: { marginTop: 4, fontSize: 24, fontWeight: '800', letterSpacing: 4, color: colores.primario, fontVariant: ['tabular-nums'] },
});
