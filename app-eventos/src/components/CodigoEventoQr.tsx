import { StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { crearContenidoQr } from '../domain/eventos/codigoEvento';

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
  tarjeta: { flex: 1, minWidth: 220, alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 8, padding: 16, borderWidth: 1, borderColor: '#E5EBE8' },
  titulo: { fontSize: 15, fontWeight: '700', color: '#173A35', marginBottom: 12 },
  qr: { padding: 8, backgroundColor: '#FFFFFF' },
  ayuda: { marginTop: 12, fontSize: 13, color: '#304A44', textAlign: 'center' },
  codigo: { marginTop: 4, fontSize: 24, fontWeight: '800', letterSpacing: 4, color: '#13695F', fontVariant: ['tabular-nums'] },
});
