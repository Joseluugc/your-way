import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { RolEvento } from '../domain/auth/authTypes';
import { MENSAJE_SIN_RED_MIEMBROS } from '../domain/eventos/membresia';
import { useMiembrosEvento } from '../hooks/useMiembrosEvento';
import CodigoEventoQr from './CodigoEventoQr';

/** Lo que necesita el bloque del evento activo. */
export interface EventoConCodigos {
  id: string;
  titulo: string;
  codigo: string | null;
  codigo_staff: string | null;
  aforo_global: number;
  abierto_at: string | null;
}

interface Props {
  evento: EventoConCodigos;
  syncUpdatedAt?: string | null;
  /** Pide confirmación y finaliza el evento (lo gestiona el dashboard). */
  onFinalizar: () => void;
  finalizando: boolean;
  onAbrir: () => void;
  abriendo: boolean;
}

const ETIQUETAS_ROL: Record<RolEvento, string> = {
  STAFF: 'Staff',
  ATTENDEE: 'Asistente',
  VIP: 'VIP',
  EXHIBITOR: 'Expositor',
};
const ROLES: readonly RolEvento[] = ['ATTENDEE', 'VIP', 'EXHIBITOR', 'STAFF'];

/**
 * Evento activo del ADMIN en el dashboard (Spec 09b, US-09b.1, US-09b.3, US-09b.4): los dos QR,
 * el botón de finalizar y los miembros con su rol. Los QR salen de SQLite y se ven sin red;
 * la lista de miembros solo con red.
 */
export default function EventoActivoAdmin({
  evento,
  syncUpdatedAt = null,
  onFinalizar,
  finalizando,
  onAbrir,
  abriendo,
}: Props) {
  return (
    <View style={styles.bloque}>
      <Text style={styles.titulo} accessibilityRole="header">
        {evento.titulo}
      </Text>

      <View style={styles.qrs}>
        {evento.codigo ? <CodigoEventoQr titulo="QR para asistentes" codigo={evento.codigo} /> : null}
        {evento.codigo_staff ? <CodigoEventoQr titulo="QR para staff" codigo={evento.codigo_staff} /> : null}
      </View>

      {evento.abierto_at === null ? (
        <View style={styles.preparacion}>
          <Text style={styles.avisoPreparacion}>Evento en preparación</Text>
          <Pressable
            onPress={onAbrir}
            disabled={abriendo}
            accessibilityRole="button"
            accessibilityLabel="Abrir evento"
            accessibilityState={{ disabled: abriendo, busy: abriendo }}
            style={[styles.botonAbrir, abriendo && styles.deshabilitado]}
          >
            {abriendo ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.botonAbrirTexto}>Abrir evento</Text>
            )}
          </Pressable>
        </View>
      ) : null}

      <ListaMiembros
        eventoId={evento.id}
        aforoGlobal={evento.aforo_global}
        refreshToken={syncUpdatedAt}
      />

      <Pressable
        onPress={onFinalizar}
        disabled={finalizando}
        accessibilityRole="button"
        accessibilityLabel="Finalizar evento"
        accessibilityHint="Los códigos dejan de servir y todos los miembros salen del evento"
        accessibilityState={{ disabled: finalizando, busy: finalizando }}
        style={[styles.botonFinalizar, finalizando && styles.deshabilitado]}
      >
        {finalizando ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <Text style={styles.botonFinalizarTexto}>Finalizar evento</Text>
        )}
      </Pressable>
    </View>
  );
}

function ListaMiembros({
  eventoId,
  aforoGlobal,
  refreshToken,
}: {
  eventoId: string;
  aforoGlobal: number;
  refreshToken: string | null;
}) {
  const {
    conectado,
    miembros,
    miembrosActivosCache,
    cargando,
    error,
    recargar,
    cambiarRol,
  } = useMiembrosEvento(eventoId, refreshToken);
  const [errorCambio, setErrorCambio] = useState<string | null>(null);
  const [cambiando, setCambiando] = useState<string | null>(null);

  async function elegirRol(userId: string, rol: RolEvento) {
    setCambiando(userId);
    setErrorCambio(await cambiarRol(userId, rol));
    setCambiando(null);
  }

  return (
    <View style={styles.miembros}>
      <Text style={styles.subtitulo} accessibilityRole="header">
        Miembros
      </Text>
      <Text
        accessibilityLabel={
          miembrosActivosCache === null
            ? `Recuento de miembros sin sincronizar. Aforo global: ${aforoGlobal}.`
            : `${miembrosActivosCache} de ${aforoGlobal} miembros unidos.`
        }
        testID="event-member-capacity-count"
        style={styles.recuento}
      >
        {miembrosActivosCache === null
          ? `Recuento sin sincronizar · aforo ${aforoGlobal}`
          : `${miembrosActivosCache} / ${aforoGlobal} miembros`}
      </Text>

      {!conectado ? (
        <Text style={styles.aviso}>{MENSAJE_SIN_RED_MIEMBROS}</Text>
      ) : cargando && miembros.length === 0 ? (
        <ActivityIndicator color="#13695F" />
      ) : error ? (
        <View style={styles.filaError}>
          <Text style={styles.error}>{error}</Text>
          <Pressable onPress={recargar} accessibilityRole="button" style={styles.botonTexto}>
            <Text style={styles.enlace}>Reintentar</Text>
          </Pressable>
        </View>
      ) : miembros.length === 0 ? (
        <Text style={styles.vacio}>Todavía no se ha unido nadie.</Text>
      ) : (
        miembros.map((miembro) => (
          <View key={miembro.userId} style={styles.miembro}>
            <Text style={styles.nombre}>{miembro.nombre}</Text>
            <View style={styles.roles} accessibilityRole="radiogroup" accessibilityLabel={`Rol de ${miembro.nombre}`}>
              {ROLES.map((rol) => {
                const elegido = miembro.rol === rol;
                return (
                  <Pressable
                    key={rol}
                    onPress={() => void elegirRol(miembro.userId, rol)}
                    disabled={elegido || cambiando !== null}
                    accessibilityRole="radio"
                    accessibilityLabel={ETIQUETAS_ROL[rol]}
                    accessibilityState={{ checked: elegido, disabled: cambiando !== null }}
                    style={[styles.rol, elegido && styles.rolElegido]}
                  >
                    <Text style={[styles.rolTexto, elegido && styles.rolTextoElegido]}>{ETIQUETAS_ROL[rol]}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ))
      )}

      {errorCambio ? (
        <Text style={styles.error} accessibilityRole="alert">
          {errorCambio}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bloque: { marginBottom: 24, gap: 16 },
  titulo: { fontSize: 18, fontWeight: '700', color: '#173A35' },
  qrs: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  miembros: { backgroundColor: '#FFFFFF', borderRadius: 8, padding: 16, borderWidth: 1, borderColor: '#E5EBE8', gap: 12 },
  subtitulo: { fontSize: 15, fontWeight: '700', color: '#173A35' },
  recuento: { color: '#13695F', fontSize: 14, fontWeight: '700' },
  aviso: { color: '#7A4A00', backgroundColor: '#FFF4E0', padding: 12, borderRadius: 8, fontSize: 14 },
  vacio: { color: '#5A6A64', fontSize: 14 },
  filaError: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  error: { color: '#B3261E', fontSize: 14 },
  botonTexto: { paddingVertical: 8, paddingHorizontal: 4 },
  enlace: { color: '#13695F', fontWeight: '600', fontSize: 14 },
  miembro: { gap: 8 },
  nombre: { fontSize: 15, color: '#173A35', fontWeight: '600' },
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  rol: { borderWidth: 1, borderColor: '#13695F', borderRadius: 16, paddingVertical: 8, paddingHorizontal: 12, minHeight: 40, justifyContent: 'center' },
  rolElegido: { backgroundColor: '#13695F' },
  rolTexto: { color: '#13695F', fontSize: 13, fontWeight: '600' },
  rolTextoElegido: { color: '#FFFFFF' },
  botonFinalizar: { backgroundColor: '#B3261E', paddingVertical: 14, borderRadius: 8, alignItems: 'center' },
  botonFinalizarTexto: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  preparacion: { gap: 8 },
  avisoPreparacion: { color: '#7A4A00', fontSize: 14, fontWeight: '600' },
  botonAbrir: { backgroundColor: '#13695F', paddingVertical: 14, borderRadius: 8, alignItems: 'center' },
  botonAbrirTexto: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  deshabilitado: { opacity: 0.6 },
});
