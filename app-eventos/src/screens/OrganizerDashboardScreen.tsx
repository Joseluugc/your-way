import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  Modal,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';
import { useOrganizerDashboard } from '../hooks/useOrganizerDashboard';
import { useStandRanking } from '../hooks/useStandRanking';
import { useValoracionesDelEvento } from '../hooks/useValoracionesDelEvento';
import { useEventos } from '../hooks/useEventos';
import { useConexion } from '../hooks/useConexion';
import { useAuth } from '../providers/AuthProvider';
import { useSync } from '../providers/SyncProvider';
import {
  AVISO_EVENTO_ACTIVO_SERVIDOR,
  eventoActivoDe,
  eventosDelPerfil,
  eventosGestionados,
} from '../domain/eventos/eventoActivo';
import {
  MENSAJE_ERROR_MEMBRESIA,
  MENSAJE_SIN_RED_ABRIR_EVENTO,
  MENSAJE_SIN_RED_FINALIZAR,
} from '../domain/eventos/membresia';
import { marcarEventoAbierto, marcarEventoFinalizado, type Evento } from '../database/eventQueries';
import { membresiaRemota } from '../sync/supabaseMembresia';
import { syncEventos } from '../sync/eventosSync';
import EventoActivoAdmin from '../components/EventoActivoAdmin';
import EditEventScreen from './EditEventScreen';
import { confirmAction, showMessage } from '../utils/dialogs';
import type { UserRole } from '../database/OrganizerDashboardRepository';
import CreateEventScreen from './CreateEventScreen'; // Importamos tu formulario
import { puedeEditarConfiguracionEvento, puedeGestionarEvento } from '../domain/eventos/permisosEvento';
import EditorTramosModal from '../components/premios/EditorTramosModal';
import TarjetaMiPulsera from '../components/TarjetaMiPulsera';
import { puedeVincularPulsera } from '../domain/auth/roles';
import ValoracionEventoResumen from '../components/ValoracionEventoResumen';
import {
  etiquetaAccesibleRanking,
  formatearMedia,
  textoActualizacion,
  textoValoraciones,
} from '../domain/gamification/rankingView';

import { colores, fuentes } from '../theme';
const ROLE_LABELS: Record<UserRole, string> = {
  ATTENDEE: 'Asistentes',
  VIP: 'VIP',
  STAFF: 'Staff',
  EXHIBITOR: 'Expositores',
};

export default function OrganizerDashboardScreen() {
  const eventosState = useEventos();
  const { lastSyncedAt, conflictoEventoActivo, requestSync } = useSync();
  const { perfil } = useAuth();
  const db = useSQLiteContext();
  const conectado = useConexion();
  const [finalizando, setFinalizando] = useState(false);
  const [abriendo, setAbriendo] = useState(false);
  const [editarEventoVisible, setEditarEventoVisible] = useState(false);
  const [premiosVisible, setPremiosVisible] = useState(false);

  // Spec 09b: el ADMIN gestiona su evento; el STAFF del evento ve el Resumen en solo lectura.
  const esAdmin = perfil?.rol === 'ADMIN';
  const eventoActivo = esAdmin && perfil ? eventoActivoDe(eventosState.eventos, perfil.id) : null;
  const puedeEditarConfiguracion =
    eventoActivo !== null && puedeEditarConfiguracionEvento(perfil, eventoActivo);
  // Spec 12 (TASK-44): el STAFF del evento y el ADMIN organizador configuran los premios de salida.
  const eventoGestionado = eventosDelPerfil(eventosState.eventos, perfil)[0] ?? null;
  const puedeConfigurarPremios =
    eventoGestionado !== null && puedeGestionarEvento(perfil, eventoGestionado);
  // Spec 14b (US-14b.6): ranking del evento que se sincroniza, el activo del ADMIN o el del STAFF.
  const eventoResumenId = esAdmin ? (eventoActivo?.id ?? null) : (perfil?.evento?.id ?? null);
  const ranking = useStandRanking(eventoResumenId);
  const { stats, loading, error, refresh } = useOrganizerDashboard(eventoResumenId);
  // La base local guarda también eventos de otras cuentas del dispositivo: solo los del perfil.
  const eventosLista = eventosGestionados(eventosState.eventos, perfil);
  // «Valoración del evento»: solo el ADMIN organizador (`eventoActivo` ya lo exige).
  const valoracionEvento = useValoracionesDelEvento(eventoActivo?.id ?? null);

  const confirmarFinalizar = (evento: Evento) => {
    if (!conectado) {
      showMessage('Sin conexión', MENSAJE_SIN_RED_FINALIZAR);
      return;
    }
    confirmAction(
      'Finalizar evento',
      `Los códigos de «${evento.titulo}» dejarán de servir y todos los miembros saldrán del evento.`,
      'Sí, estoy seguro',
      () => {
        setFinalizando(true);
        membresiaRemota
          .finalizarEvento(evento.id)
          .then(async () => {
            await marcarEventoFinalizado(db, evento.id, new Date().toISOString());
            requestSync();
            showMessage('Evento finalizado', 'Ya puedes crear un evento nuevo.');
          })
          .catch((error: unknown) => {
            console.warn('No se pudo finalizar el evento.', error);
            showMessage('Error', MENSAJE_ERROR_MEMBRESIA);
          })
          .finally(() => setFinalizando(false));
      },
    );
  };

  const confirmarAbrir = (evento: Evento) => {
    if (!conectado) {
      showMessage('Sin conexión', MENSAJE_SIN_RED_ABRIR_EVENTO);
      return;
    }
    confirmAction(
      'Abrir evento',
      `Al abrir «${evento.titulo}», los asistentes podrán unirse y el evento no podrá volver a preparación.`,
      'Abrir evento',
      () => {
        setAbriendo(true);
        void (async () => {
          try {
            await syncEventos(db);
            const resultado = await membresiaRemota.abrirEvento(evento.id);
            if (resultado.resultado === 'abierto' || resultado.resultado === 'ya_abierto') {
              await marcarEventoAbierto(db, evento.id, resultado.abiertoAt);
              requestSync();
              showMessage('Evento abierto', 'Los asistentes ya pueden unirse al evento.');
            } else if (resultado.resultado === 'no_autorizado') {
              showMessage('No autorizado', 'Solo el ADMIN organizador puede abrir este evento.');
            } else if (resultado.resultado === 'finalizado') {
              showMessage('Evento finalizado', 'No se puede abrir un evento finalizado.');
            } else {
              showMessage('Error', 'No se encontró el evento en el servidor.');
            }
          } catch (error: unknown) {
            console.warn('No se pudo abrir el evento.', error);
            showMessage('Error', MENSAJE_ERROR_MEMBRESIA);
          } finally {
            setAbriendo(false);
          }
        })();
      },
    );
  };

  const confirmarBorrado = (evento: Evento) => {
    confirmAction('Eliminar evento', `¿Seguro que quieres eliminar "${evento.titulo}"?`, 'Eliminar', () => {
      eventosState.remove(evento.id).catch(() => {
        showMessage('Error', 'No se pudo eliminar el evento.');
      });
    });
  };

  const refrescarTodo = () => {
    refresh();
    eventosState.refresh();
  };
  
  // Estado para controlar la visibilidad del modal del formulario
  const [modalVisible, setModalVisible] = useState(false);

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={loading && stats !== null} onRefresh={refrescarTodo} tintColor={colores.primario} />
        }
      >
        <View style={styles.header}>
          <View>
            <Text style={styles.eyebrow}>YOUR WAY / ORGANIZACIÓN</Text>
            <Text style={styles.title}>Resumen del evento</Text>
            <Text style={styles.syncLabel}>
              {lastSyncedAt
                ? `Última sincronización: ${lastSyncedAt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`
                : 'Sin sincronizar'}
            </Text>
          </View>
          <View style={styles.localBadge}>
            <View style={styles.localDot} />
            <Text style={styles.localLabel}>Datos locales</Text>
          </View>
        </View>

        {/* Spec 15: el STAFF también vincula su pulsera (el ADMIN organizador no es miembro). */}
        {puedeVincularPulsera(perfil ?? null) ? <TarjetaMiPulsera /> : null}

        {/* Spec 09b: el evento creado sin conexión choca con otro activo en Supabase. */}
        {conflictoEventoActivo ? (
          <Text style={styles.avisoConflicto} accessibilityRole="alert">
            {AVISO_EVENTO_ACTIVO_SERVIDOR}
          </Text>
        ) : null}

        {eventoActivo ? (
          <EventoActivoAdmin
            evento={eventoActivo}
            finalizando={finalizando}
            abriendo={abriendo}
            onAbrir={() => confirmarAbrir(eventoActivo)}
            onFinalizar={() => confirmarFinalizar(eventoActivo)}
          />
        ) : null}
        {puedeEditarConfiguracion && eventoActivo ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Editar aforo y plano del evento"
            onPress={() => setEditarEventoVisible(true)}
            style={styles.editEventButton}
          >
            <Text style={styles.editEventButtonText}>Editar aforo y plano</Text>
          </Pressable>
        ) : null}
        {puedeConfigurarPremios ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Configurar los premios de salida"
            onPress={() => setPremiosVisible(true)}
            style={styles.editEventButton}
          >
            <Text style={styles.editEventButtonText}>Premios de salida</Text>
          </Pressable>
        ) : null}

        {/* BOTÓN PARA ABRIR EL FORMULARIO DE EVENTOS (solo el ADMIN crea eventos) */}
        {esAdmin ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Crear nuevo evento"
            accessibilityHint="Abre el formulario para añadir un evento a la agenda"
            style={styles.createButton}
            onPress={() => setModalVisible(true)}
            activeOpacity={0.8}
          >
            <Text style={styles.buttonText}>+ Crear Nuevo Evento</Text>
          </TouchableOpacity>
        ) : null}

        <SectionHeading
          title="Eventos programados"
          detail={esAdmin ? 'Guardados en la base local · mantén pulsado para eliminar' : 'Guardados en la base local'}
        />
        {eventosState.error ? (
          <EmptyPanel text={eventosState.error} />
        ) : eventosState.loading && eventosLista.length === 0 ? (
          <ActivityIndicator color={colores.primario} />
        ) : eventosLista.length > 0 ? (
          <View style={styles.listSurface}>
            {eventosLista.map((evento, index) => (
              <Pressable
                key={evento.id}
                accessibilityRole="button"
                accessibilityLabel={`${evento.titulo}. ${formatearRango(evento)}. ${evento.ubicacion}${
                  evento.sync_status === 'pending' ? '. Pendiente de sincronizar' : ''
                }`}
                accessibilityHint={esAdmin ? 'Mantén pulsado para eliminar el evento' : undefined}
                onLongPress={esAdmin ? () => confirmarBorrado(evento) : undefined}
                style={[styles.eventRow, index === eventosLista.length - 1 && styles.lastRow]}
              >
                <Text numberOfLines={1} style={styles.rowTitle}>{evento.titulo}</Text>
                <Text style={styles.rowDetail}>{formatearRango(evento)}</Text>
                <Text numberOfLines={1} style={styles.rowDetail}>{evento.ubicacion}</Text>
                {evento.sync_status === 'pending' && (
                  <Text style={styles.pendingLabel}>Pendiente de sincronizar</Text>
                )}
              </Pressable>
            ))}
          </View>
        ) : (
          <EmptyPanel
            text={esAdmin ? 'Todavía no hay eventos. Crea el primero con el botón de arriba.' : 'Todavía no hay eventos.'}
          />
        )}

        {error ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reintentar la carga de estadísticas"
              onPress={refresh}
              style={styles.retryButton}
            >
              <Text style={styles.retryText}>Reintentar</Text>
            </Pressable>
          </View>
        ) : null}

        {loading && stats === null ? (
          <View style={styles.loadingState}>
            <ActivityIndicator size="large" color={colores.primario} />
            <Text style={styles.mutedText}>Cargando estadísticas…</Text>
          </View>
        ) : stats ? (
          <>
            <View style={styles.metricsGrid}>
              <Metric label="USUARIOS" value={stats.totalUsers} tone="teal" />
              <Metric label="LEADS" value={stats.totalLeads} tone="coral" />
              <Metric label="SELLOS" value={stats.totalStamps} tone="gold" />
              <Metric label="ESTANDS" value={stats.totalStands} tone="blue" />
            </View>

            <SectionHeading title="Asistencia" detail="Usuarios registrados por perfil" />
            <View style={styles.roleList}>
              {stats.usersByRole.map((row, index) => {
                const share = stats.totalUsers === 0 ? 0 : (row.total / stats.totalUsers) * 100;
                return (
                  <View key={row.role} style={styles.roleRow}>
                    <View style={styles.roleCopy}>
                      <Text style={styles.rowTitle}>{ROLE_LABELS[row.role]}</Text>
                      <Text style={styles.rowValue}>{row.total}</Text>
                    </View>
                    <View style={styles.track}>
                      <View
                        style={[
                          styles.bar,
                          styles.roleBar,
                          { width: `${share}%`, backgroundColor: ROLE_COLORS[index] },
                        ]}
                      />
                    </View>
                  </View>
                );
              })}
              {stats.totalUsers === 0 ? <EmptyLine text="Todavía no hay usuarios registrados." /> : null}
            </View>

            <SectionHeading title="Actividad por estand" detail="Posición, media y número de valoraciones" />
            {ranking && ranking.entradas.length > 0 ? (
              <View style={styles.listSurface}>
                {ranking.entradas.map((entrada, index) => (
                  <View
                    key={entrada.standId}
                    accessible
                    accessibilityLabel={etiquetaAccesibleRanking(entrada)}
                    style={[styles.standRow, index === ranking.entradas.length - 1 && styles.lastRow]}
                  >
                    <View style={styles.standIdentity}>
                      <Text style={styles.rank}>{String(entrada.position).padStart(2, '0')}</Text>
                      <View style={styles.standCopy}>
                        <Text numberOfLines={1} style={styles.rowTitle}>{entrada.standName}</Text>
                      </View>
                    </View>
                    <View style={styles.ratingBlock}>
                      <Text style={styles.ratingValue}>{formatearMedia(entrada.averageStars)}</Text>
                      <Text style={styles.ratingCaption}>{textoValoraciones(entrada.ratingCount)}</Text>
                    </View>
                  </View>
                ))}
              </View>
            ) : (
              <EmptyPanel
                text={
                  eventoResumenId === null
                    ? 'No hay un evento activo'
                    : 'Los estands aparecerán aquí cuando estén registrados.'
                }
              />
            )}
            {ranking ? <Text style={styles.rowDetail}>{textoActualizacion(ranking.actualizadoAt)}</Text> : null}

            {eventoActivo && valoracionEvento ? (
              <>
                <SectionHeading title="Valoración del evento" detail="Media, valoraciones y comentarios" />
                <ValoracionEventoResumen datos={valoracionEvento} />
              </>
            ) : null}

            <SectionHeading title="Aforo por zona" detail="Ocupación actual frente a capacidad" />
            {stats.zones.length > 0 ? (
              <View style={styles.zoneList}>
                {stats.zones.map((zone) => {
                  const percentage = zone.occupancyPercentage;
                  const progressWidth = Math.min(Math.max(percentage ?? 0, 0), 100);
                  const occupancyColor = zone.occupancyLevel === 'full'
                    ? colores.peligro
                    : zone.occupancyLevel === 'medium'
                      ? colores.aviso
                      : zone.occupancyLevel === 'available'
                        ? colores.exito
                        : colores.bordeControl;
                  return (
                    <View key={zone.id} style={styles.zoneItem}>
                      <View style={styles.zoneTopline}>
                        <Text numberOfLines={1} style={styles.rowTitle}>{zone.name}</Text>
                        <Text style={styles.zoneCount}>
                          {zone.currentCapacity} / {zone.maxCapacity}
                        </Text>
                      </View>
                      <View style={styles.track}>
                        <View
                          style={[
                            styles.bar,
                            styles.zoneBar,
                            { width: `${progressWidth}%`, backgroundColor: occupancyColor },
                          ]}
                        />
                      </View>
                      <Text style={styles.rowDetail}>
                        {percentage === null
                          ? 'Aforo no disponible'
                          : `${Math.round(percentage)}% ocupado · ${
                              zone.occupancyLevel === 'full'
                                ? 'Rojo'
                                : zone.occupancyLevel === 'medium'
                                  ? 'Amarillo'
                                  : 'Verde'
                            }`}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ) : (
              <EmptyPanel text="No hay zonas configuradas todavía." />
            )}

            <Text style={styles.footerNote}>Resumen calculado desde la base local del dispositivo.</Text>
          </>
        ) : null}
      </ScrollView>

      {/* MODAL QUE CONTIENE EL FORMULARIO DE EVENTOS */}
      <Modal
        visible={modalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalHeader}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Cancelar y cerrar el formulario"
            onPress={() => setModalVisible(false)}
          >
            <Text style={styles.closeText}>Cancelar</Text>
          </TouchableOpacity>
          <Text style={styles.modalTitle}>Nuevo Evento</Text>
          <View style={{ width: 70 }} />
        </View>
        
        <CreateEventScreen 
          onClose={() => {
            setModalVisible(false);
          }} 
        />
      </Modal>

      {eventoActivo ? (
        <Modal
          visible={editarEventoVisible}
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => setEditarEventoVisible(false)}
        >
          <View style={styles.modalHeader}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Cancelar y cerrar edición del evento"
              onPress={() => setEditarEventoVisible(false)}
            >
              <Text style={styles.closeText}>Cancelar</Text>
            </TouchableOpacity>
            <Text style={styles.modalTitle}>Editar evento</Text>
            <View style={{ width: 70 }} />
          </View>
          <EditEventScreen evento={eventoActivo} onClose={() => setEditarEventoVisible(false)} />
        </Modal>
      ) : null}
      {premiosVisible && eventoGestionado && puedeConfigurarPremios ? (
        <EditorTramosModal eventoId={eventoGestionado.id} onClose={() => setPremiosVisible(false)} />
      ) : null}

    </SafeAreaView>
  );
}

function formatearRango(evento: Evento): string {
  const inicio = new Date(evento.fecha_inicio);
  const fin = new Date(evento.fecha_fin);
  const fecha = (d: Date) => d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
  const hora = (d: Date) => d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  return fecha(inicio) === fecha(fin)
    ? `${fecha(inicio)} · ${hora(inicio)} – ${hora(fin)}`
    : `${fecha(inicio)} ${hora(inicio)} – ${fecha(fin)} ${hora(fin)}`;
}

function Metric({ label, value, tone }: { label: string; value: number; tone: MetricTone }) {
  return (
    <View style={styles.metricCell}>
      <View style={[styles.metricAccent, { backgroundColor: TONE_COLORS[tone] }]} />
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{value.toLocaleString('es-ES')}</Text>
    </View>
  );
}

function SectionHeading({ title, detail }: { title: string; detail: string }) {
  return (
    <View style={styles.sectionHeading}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <Text style={styles.sectionDetail}>{detail}</Text>
    </View>
  );
}

function EmptyLine({ text }: { text: string }) {
  return <Text style={styles.emptyLine}>{text}</Text>;
}

function EmptyPanel({ text }: { text: string }) {
  return (
    <View style={styles.emptyPanel}>
      <Text style={styles.emptyLine}>{text}</Text>
    </View>
  );
}

type MetricTone = 'teal' | 'coral' | 'gold' | 'blue';

const TONE_COLORS: Record<MetricTone, string> = {
  teal: colores.primario,
  coral: colores.peligro,
  gold: colores.aviso,
  blue: colores.primario,
};

const ROLE_COLORS = [colores.primario, colores.aviso, colores.acento, colores.exito];

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colores.superficieAlta },
  content: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 36 },
  header: {
    minHeight: 82,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10, // Un poco menos de margen para acoplar el botón
  },
  eyebrow: { color: colores.textoSuave, fontSize: 11, fontWeight: '700', letterSpacing: 0.7 },
  title: { color: colores.texto, fontSize: 22, fontFamily: fuentes.pixel, marginTop: 5 },
  localBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 2,
    backgroundColor: colores.superficieAlta,
  },
  localDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colores.primario, marginRight: 6 },
  localLabel: { color: colores.primario, fontSize: 11, fontWeight: '600' },
  syncLabel: { color: colores.textoSuave, fontSize: 11, marginTop: 4 },
  avisoConflicto: { backgroundColor: colores.superficieAlta, color: colores.aviso, padding: 12, borderRadius: 2, marginBottom: 16, fontSize: 14 },
  pendingLabel: { color: colores.aviso, fontSize: 11, fontWeight: '600', marginTop: 4 },
  
  // ESTILOS NUEVOS PARA EL BOTÓN Y EL MODAL
  createButton: { backgroundColor: colores.primario, paddingHorizontal: 20, paddingVertical: 14, borderRadius: 2, alignItems: 'center', marginBottom: 20, elevation: 2, shadowColor: colores.sombra, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 4 },
  editEventButton: { alignSelf: 'stretch', borderWidth: 1, borderColor: colores.primario, borderRadius: 2, alignItems: 'center', paddingVertical: 12, marginBottom: 16 },
  editEventButtonText: { color: colores.primario, fontSize: 15, fontFamily: fuentes.pixel },
  buttonText: { color: colores.sobreNeon, fontSize: 15, fontFamily: fuentes.pixel },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, backgroundColor: colores.superficie, borderBottomWidth: 1, borderBottomColor: colores.borde },
  closeText: { color: colores.primario, fontSize: 16, fontWeight: '600' },
  modalTitle: { fontSize: 18, fontFamily: fuentes.pixel, color: colores.texto },
  
  errorBanner: {
    backgroundColor: colores.superficieAlta,
    borderLeftWidth: 3,
    borderLeftColor: colores.peligro,
    padding: 12,
    marginBottom: 16,
  },
  errorText: { color: colores.peligro, fontSize: 13 },
  retryButton: { alignSelf: 'flex-start', marginTop: 8, paddingVertical: 3 },
  retryText: { color: colores.peligro, fontSize: 13, fontWeight: '700' },
  loadingState: { minHeight: 240, alignItems: 'center', justifyContent: 'center', gap: 12 },
  mutedText: { color: colores.textoSuave, fontSize: 14 },
  metricsGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5, marginBottom: 8 },
  metricCell: {
    position: 'relative',
    width: '47%',
    minHeight: 96,
    flexGrow: 1,
    marginHorizontal: 5,
    marginBottom: 10,
    padding: 14,
    backgroundColor: colores.superficie,
    borderRadius: 2,
    overflow: 'hidden',
  },
  metricAccent: { position: 'absolute', top: 0, left: 0, right: 0, height: 3 },
  metricLabel: { color: colores.textoSuave, fontSize: 10, fontWeight: '700', letterSpacing: 0.6 },
  metricValue: { color: colores.texto, fontSize: 27, fontWeight: '700', marginTop: 9 },
  sectionHeading: { marginTop: 20, marginBottom: 12 },
  sectionTitle: { color: colores.texto, fontSize: 18, fontFamily: fuentes.pixel },
  sectionDetail: { color: colores.textoSuave, fontSize: 12, marginTop: 3 },
  roleList: { paddingHorizontal: 2 },
  roleRow: { marginBottom: 12 },
  roleCopy: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  rowTitle: { color: colores.texto, fontSize: 14, fontWeight: '600', flexShrink: 1 },
  rowValue: { color: colores.texto, fontSize: 14, fontWeight: '700' },
  track: { height: 7, backgroundColor: colores.superficieAlta, borderRadius: 5, overflow: 'hidden' },
  bar: { height: '100%', borderRadius: 5 },
  roleBar: { minWidth: 0 },
  listSurface: { backgroundColor: colores.superficie, borderRadius: 2, paddingHorizontal: 14 },
  standRow: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colores.borde,
  },
  lastRow: { borderBottomWidth: 0 },
  eventRow: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colores.borde,
  },
  standIdentity: { flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 12 },
  rank: { width: 29, color: colores.textoSuave, fontSize: 12, fontWeight: '700' },
  standCopy: { flex: 1 },
  rowDetail: { color: colores.textoSuave, fontSize: 11, marginTop: 3 },
  ratingBlock: { minWidth: 66, alignItems: 'flex-end' },
  ratingValue: { color: colores.aviso, fontSize: 17, fontWeight: '700' },
  ratingCaption: { color: colores.textoSuave, fontSize: 10, marginTop: 2 },
  zoneList: { gap: 15 },
  zoneItem: { paddingHorizontal: 2 },
  zoneTopline: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 7, gap: 12 },
  zoneCount: { color: colores.textoSuave, fontSize: 13, fontWeight: '700' },
  zoneBar: { backgroundColor: colores.peligro },
  emptyPanel: { padding: 15, backgroundColor: colores.superficie, borderRadius: 2 },
  emptyLine: { color: colores.textoSuave, fontSize: 13, paddingVertical: 4 },
  footerNote: { color: colores.textoSuave, fontSize: 11, textAlign: 'center', marginTop: 28 },
});