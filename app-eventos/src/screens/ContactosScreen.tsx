import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import TarjetaMiPulsera from '../components/TarjetaMiPulsera';
import type { ContactoGuardado } from '../database/LeadRepository';
import { vistaContacto, type VistaContacto } from '../domain/b2b/contacto';
import type { LeadScanTone } from '../domain/b2b/leadScan';
import { useContactos } from '../hooks/useContactos';

import { colores, fuentes } from '../theme';
const COLORS = {
  primary: colores.primario,
  text: colores.texto,
  muted: colores.textoSuave,
  background: colores.superficieAlta,
  surface: colores.superficie,
  border: colores.borde,
  danger: colores.peligro,
  link: colores.primario,
};

/** Colores del resultado con contraste WCAG AA (texto ≥ 4,5:1 sobre su fondo). */
const TONE: Record<LeadScanTone, { background: string; border: string; text: string }> = {
  success: { background: colores.superficieAlta, border: colores.primario, text: colores.texto },
  info: { background: colores.superficieAlta, border: colores.primario, text: colores.primario },
  warning: { background: colores.superficieAlta, border: colores.aviso, text: colores.aviso },
};

/**
 * Contactos B2B (Spec 15): «Lectura networking» (US-15.4) lee con el móvil la pulsera de otra
 * persona del evento y guarda su contacto sin conexión. Debajo, la lista de contactos del evento
 * (US-15.5), leída de SQLite: su nombre, empresa y LinkedIn llegan con la sincronización y, hasta
 * entonces, el contacto aparece como pendiente. Al pulsar un contacto sincronizado se abre su
 * ficha con nombre, apellidos, correo y teléfono (los dos últimos, si los comparte).
 */
export default function ContactosScreen() {
  const {
    puedeUsar,
    leyendo,
    resultado,
    error,
    contactos,
    huboDescartados,
    leerPulsera,
    cancelar,
    limpiarResultado,
    abrirLinkedin,
  } = useContactos();
  const [ficha, setFicha] = useState<VistaContacto | null>(null);

  if (!puedeUsar) {
    return (
      <View style={styles.centered}>
        <Text style={styles.heading} accessibilityRole="header">
          Contactos
        </Text>
        <Text style={styles.text}>Únete a un evento para guardar los contactos de otros asistentes.</Text>
      </View>
    );
  }

  const tone = resultado ? TONE[resultado.tone] : null;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.container}>
      <Text style={styles.heading} accessibilityRole="header">
        Contactos
      </Text>
      <Text style={styles.text}>
        Acerca el móvil a la pulsera de otra persona para guardar su contacto. Funciona sin conexión.
      </Text>

      <TarjetaMiPulsera />

      {resultado && tone ? (
        <View
          style={[styles.result, { backgroundColor: tone.background, borderColor: tone.border }]}
          testID={`lead-result-${resultado.tone}`}
        >
          <View
            accessible
            accessibilityRole="alert"
            accessibilityLabel={resultado.announcement}
            accessibilityLiveRegion="assertive"
            style={styles.resultCopy}
          >
            <Text
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[styles.resultIcon, { color: tone.text }]}
            >
              {resultado.icon}
            </Text>
            <Text style={[styles.resultTitle, { color: tone.text }]}>{resultado.title}</Text>
            <Text style={[styles.resultMessage, { color: tone.text }]}>{resultado.message}</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Leer otra pulsera"
            onPress={limpiarResultado}
            style={[styles.secondaryButton, { borderColor: tone.text }]}
          >
            <Text style={[styles.secondaryButtonText, { color: tone.text }]}>Leer otra pulsera</Text>
          </Pressable>
        </View>
      ) : null}

      {!resultado ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={leyendo ? 'Leyendo pulsera' : 'Iniciar lectura networking'}
          accessibilityState={{ disabled: leyendo, busy: leyendo }}
          disabled={leyendo}
          onPress={() => void leerPulsera()}
          style={[styles.primaryButton, leyendo && styles.primaryButtonBusy]}
        >
          {leyendo ? <ActivityIndicator color={colores.sobreNeon} /> : null}
          <Text style={styles.primaryButtonText}>
            {leyendo ? 'Acerca el móvil a la pulsera…' : 'Lectura networking'}
          </Text>
        </Pressable>
      ) : null}

      {leyendo ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancelar lectura"
          onPress={cancelar}
          style={styles.secondaryButton}
        >
          <Text style={styles.secondaryButtonText}>Cancelar</Text>
        </Pressable>
      ) : null}

      {error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      ) : null}

      {huboDescartados ? (
        <Text accessibilityRole="alert" style={styles.aviso} testID="contactos-descartados">
          Se descartó un contacto que no se pudo verificar.
        </Text>
      ) : null}

      <Text style={styles.subheading} accessibilityRole="header">
        {`Tus contactos en este evento (${contactos.length})`}
      </Text>
      {contactos.length === 0 ? (
        <View style={styles.vacio} testID="contactos-vacio">
          <Text style={styles.vacioTitulo}>Aún no tienes contactos</Text>
          <Text style={styles.text}>
            Pulsa «Lectura networking» y acerca el móvil a la pulsera de otra persona para guardar su contacto.
          </Text>
        </View>
      ) : (
        contactos.map((contacto) => (
          <FilaContacto key={contacto.id} contacto={contacto} onAbrirLinkedin={abrirLinkedin} onVerFicha={setFicha} />
        ))
      )}

      <FichaContacto vista={ficha} onCerrar={() => setFicha(null)} onAbrirLinkedin={abrirLinkedin} />
    </ScrollView>
  );
}

function FilaContacto({
  contacto,
  onAbrirLinkedin,
  onVerFicha,
}: {
  contacto: ContactoGuardado;
  onAbrirLinkedin: (url: string) => void;
  onVerFicha: (vista: VistaContacto) => void;
}) {
  const vista = vistaContacto(contacto);
  const nombre = vista.nombre ?? 'Contacto pendiente de sincronizar';
  // Nombre, empresa y LinkedIn sin enlace se leen juntos; el enlace es un elemento aparte.
  const etiqueta = [nombre, vista.empresa, vista.linkedinTexto].filter(Boolean).join('. ');
  const datos = (
    <>
      <Text style={[styles.contactoNombre, vista.pendienteDeDatos && styles.contactoPendiente]}>{nombre}</Text>
      {vista.pendienteDeDatos ? (
        <Text style={styles.contactoDetalle}>Sus datos llegarán cuando el móvil se sincronice.</Text>
      ) : null}
      {vista.empresa ? <Text style={styles.contactoDetalle}>{vista.empresa}</Text> : null}
      {vista.linkedinTexto ? <Text style={styles.contactoDetalle}>{vista.linkedinTexto}</Text> : null}
    </>
  );
  return (
    <View style={styles.contacto} testID="contacto">
      {/* Hasta sincronizar no hay ficha que abrir. */}
      {vista.pendienteDeDatos ? (
        <View accessible accessibilityLabel={etiqueta}>
          {datos}
        </View>
      ) : (
        <Pressable
          onPress={() => onVerFicha(vista)}
          accessibilityRole="button"
          accessibilityLabel={etiqueta}
          accessibilityHint="Muestra sus datos de contacto"
        >
          {datos}
        </Pressable>
      )}
      {vista.linkedinEnlace ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Abrir el LinkedIn de ${nombre}`}
          accessibilityHint="Se abre fuera de la app"
          onPress={() => onAbrirLinkedin(vista.linkedinEnlace as string)}
          hitSlop={8}
          style={styles.enlace}
        >
          <Text style={styles.enlaceTexto}>Ver LinkedIn</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** Ficha de un contacto: sus datos personales y, si los comparte, su correo y su teléfono. */
function FichaContacto({
  vista,
  onCerrar,
  onAbrirLinkedin,
}: {
  vista: VistaContacto | null;
  onCerrar: () => void;
  onAbrirLinkedin: (url: string) => void;
}) {
  const comparte = vista !== null && (vista.email !== null || vista.telefono !== null);
  return (
    <Modal visible={vista !== null} transparent animationType="fade" onRequestClose={onCerrar}>
      <View style={styles.fondoModal}>
        {vista ? (
          <View style={styles.ficha} accessibilityViewIsModal testID="ficha-contacto">
            <Text style={styles.heading} accessibilityRole="header">
              {vista.nombre}
            </Text>
            <DatoFicha etiqueta="Nombre" valor={vista.soloNombre} />
            <DatoFicha etiqueta="Apellidos" valor={vista.apellidos} />
            <DatoFicha etiqueta="Correo" valor={vista.email} />
            <DatoFicha etiqueta="Teléfono" valor={vista.telefono} />
            <DatoFicha etiqueta="Empresa" valor={vista.empresa} />
            <DatoFicha etiqueta="LinkedIn" valor={vista.linkedinTexto} />
            {vista.linkedinEnlace ? (
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={`Abrir el LinkedIn de ${vista.nombre ?? 'este contacto'}`}
                accessibilityHint="Se abre fuera de la app"
                onPress={() => onAbrirLinkedin(vista.linkedinEnlace as string)}
                hitSlop={8}
                style={styles.enlace}
              >
                <Text style={styles.enlaceTexto}>Ver LinkedIn</Text>
              </Pressable>
            ) : null}
            {!comparte ? (
              <Text style={styles.text}>Esta persona no comparte su correo ni su teléfono.</Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cerrar ficha"
              onPress={onCerrar}
              style={styles.secondaryButton}
            >
              <Text style={styles.secondaryButtonText}>Cerrar</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

function DatoFicha({ etiqueta, valor }: { etiqueta: string; valor: string | null }) {
  if (!valor) return null;
  return (
    <View accessible accessibilityLabel={`${etiqueta}: ${valor}`} style={styles.dato}>
      <Text style={styles.datoEtiqueta}>{etiqueta}</Text>
      <Text style={styles.datoValor} selectable>
        {valor}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.background },
  container: { padding: 16, gap: 16 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
    backgroundColor: COLORS.background,
  },
  heading: { fontSize: 22, fontFamily: fuentes.pixel, color: COLORS.text },
  subheading: { fontSize: 18, fontWeight: '700', color: COLORS.text, marginTop: 8 },
  text: { fontSize: 16, color: COLORS.muted, lineHeight: 22 },
  primaryButton: {
    minHeight: 56,
    borderRadius: 2,
    backgroundColor: COLORS.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  primaryButtonBusy: { opacity: 0.85 },
  primaryButtonText: { color: colores.sobreNeon, fontSize: 15, fontFamily: fuentes.pixel },
  secondaryButton: {
    minHeight: 48,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  secondaryButtonText: { color: COLORS.primary, fontSize: 15, fontFamily: fuentes.pixel },
  result: { borderWidth: 2, borderRadius: 2, padding: 16, gap: 16 },
  resultCopy: { alignItems: 'center', gap: 6 },
  resultIcon: { fontSize: 40, fontWeight: '700' },
  resultTitle: { fontSize: 22, fontFamily: fuentes.pixel, textAlign: 'center' },
  resultMessage: { fontSize: 16, textAlign: 'center', lineHeight: 22 },
  error: { color: COLORS.danger, fontSize: 15 },
  aviso: { color: colores.aviso, fontSize: 15 },
  contacto: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 2,
    padding: 14,
    gap: 4,
  },
  contactoNombre: { fontSize: 16, fontWeight: '600', color: COLORS.text },
  contactoPendiente: { fontWeight: '400', fontStyle: 'italic', color: COLORS.muted },
  contactoDetalle: { fontSize: 15, color: COLORS.muted },
  enlace: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  enlaceTexto: { fontSize: 16, fontWeight: '600', color: COLORS.link, textDecorationLine: 'underline' },
  vacio: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 2,
    padding: 16,
    gap: 6,
  },
  vacioTitulo: { fontSize: 16, fontWeight: '600', color: COLORS.text },
  fondoModal: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.45)', justifyContent: 'center', padding: 24 },
  ficha: { backgroundColor: COLORS.surface, borderRadius: 2, padding: 20, gap: 12 },
  dato: { gap: 2 },
  datoEtiqueta: { fontSize: 13, fontWeight: '600', color: COLORS.muted },
  datoValor: { fontSize: 16, color: COLORS.text },
});
