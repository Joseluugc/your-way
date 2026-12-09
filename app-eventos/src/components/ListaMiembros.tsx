import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { RolEvento } from '../domain/auth/authTypes';
import { filtrarMiembros, MENSAJE_SIN_RED_MIEMBROS } from '../domain/eventos/membresia';
import { useMiembrosEvento } from '../hooks/useMiembrosEvento';

import { colores, fuentes } from '../theme';
const ETIQUETAS_ROL: Record<RolEvento, string> = {
  STAFF: 'Staff',
  ATTENDEE: 'Asistente',
  VIP: 'VIP',
  EXHIBITOR: 'Expositor',
};
const ROLES: readonly RolEvento[] = ['ATTENDEE', 'VIP', 'EXHIBITOR', 'STAFF'];

/**
 * Miembros del evento del ADMIN organizador (Spec 09b, US-09b.4): recuento frente al aforo,
 * buscador por nombre, apellidos o correo y el rol de cada uno. La lista y el cambio de rol
 * requieren red; el recuento se guarda en SQLite para verse sin conexión.
 */
export default function ListaMiembros({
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
  const [busqueda, setBusqueda] = useState('');
  const [errorCambio, setErrorCambio] = useState<string | null>(null);
  const [cambiando, setCambiando] = useState<string | null>(null);
  const encontrados = filtrarMiembros(miembros, busqueda);

  async function elegirRol(userId: string, rol: RolEvento) {
    setCambiando(userId);
    setErrorCambio(await cambiarRol(userId, rol));
    setCambiando(null);
  }

  return (
    <View style={styles.miembros}>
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
        <ActivityIndicator color={colores.primario} />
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
        <>
          <TextInput
            style={styles.buscador}
            value={busqueda}
            onChangeText={setBusqueda}
            placeholder="Buscar por nombre o correo"
            placeholderTextColor={colores.textoSuave}
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
            returnKeyType="search"
            accessibilityLabel="Buscar miembro por nombre o correo"
          />
          {busqueda.trim() ? (
            <Text style={styles.vacio} accessibilityLiveRegion="polite">
              {encontrados.length === 1 ? '1 resultado' : `${encontrados.length} resultados`}
            </Text>
          ) : null}
          {encontrados.length === 0 ? (
            <Text style={styles.vacio}>Ningún miembro coincide con la búsqueda.</Text>
          ) : (
            encontrados.map((miembro) => (
              <View key={miembro.userId} style={styles.miembro}>
                <Text style={styles.nombre}>{miembro.nombre}</Text>
                {miembro.email ? <Text style={styles.email}>{miembro.email}</Text> : null}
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
        </>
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
  miembros: { backgroundColor: colores.superficie, borderRadius: 2, padding: 16, borderWidth: 1, borderColor: colores.borde, gap: 12 },
  recuento: { color: colores.primario, fontSize: 14, fontWeight: '700' },
  aviso: { color: colores.aviso, backgroundColor: colores.superficieAlta, padding: 12, borderRadius: 2, fontSize: 14 },
  vacio: { color: colores.textoSuave, fontSize: 14 },
  filaError: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  error: { color: colores.peligro, fontSize: 14 },
  botonTexto: { paddingVertical: 8, paddingHorizontal: 4, fontFamily: fuentes.pixel },
  enlace: { color: colores.primario, fontWeight: '600', fontSize: 14 },
  buscador: {
    borderWidth: 1,
    borderColor: colores.bordeControl,
    borderRadius: 2,
    padding: 12,
    fontSize: 15,
    backgroundColor: colores.superficieAlta,
    color: colores.texto,
  },
  miembro: { gap: 6, borderTopWidth: 1, borderTopColor: colores.borde, paddingTop: 12 },
  nombre: { fontSize: 15, color: colores.texto, fontWeight: '600' },
  email: { fontSize: 13, color: colores.textoSuave },
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  rol: { borderWidth: 1, borderColor: colores.primario, borderRadius: 2, paddingVertical: 8, paddingHorizontal: 12, minHeight: 40, justifyContent: 'center' },
  rolElegido: { backgroundColor: colores.primario },
  rolTexto: { color: colores.primario, fontSize: 13, fontWeight: '600' },
  rolTextoElegido: { color: colores.sobreNeon },
});
