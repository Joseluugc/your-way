import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';
import EventMapCanvas, {
  getOccupancyFreshnessLabel,
} from '../components/EventMapCanvas';
import { MapRepository } from '../database/MapRepository';
import { createOrUpdateStand, generateUuidV4 } from '../domain/map/manageStand';
import type { MapAreaPoint, Stand, Zone } from '../domain/map/mapTypes';
import { estandEnSalaVip, salaAdmiteLogrosYPegatina } from '../domain/map/salaVip';
import { createOrUpdateZone, type ZoneManagementActor } from '../domain/map/manageZone';
import { SupabaseMapDataSource } from '../sync/supabaseMapDataSource';
import NotificationCenter from '../components/NotificationCenter';
import SelectorExpositor from '../components/SelectorExpositor';
import type { MiembroEvento } from '../domain/eventos/membresia';
import { puedeGestionarEvento } from '../domain/eventos/permisosEvento';
import { expositoresDelEvento } from '../domain/retos/expositor';
import { puedeEditarReto, type RetoStand, type TipoReto } from '../domain/retos/reto';
import { RetoRepository } from '../database/RetoRepository';
import EditorRetoModal from '../components/retos/EditorRetoModal';
import RetosDelEstand from '../components/retos/RetosDelEstand';
import EtiquetaNfcEstand, { EtiquetaNfcEstandNuevo } from '../components/EtiquetaNfcEstand';
import { EtiquetaEstandRepository } from '../database/EtiquetaEstandRepository';
import {
  comprobarEtiquetaLibre,
  describirAsignacion,
  guardarEtiquetaEstandNuevo,
} from '../domain/nfc/etiquetaEstand';
import { systemClock } from '../lib/systemAdapters';
import { useSync } from '../providers/SyncProvider';
import EditorLogros, { type BorradorLogroUi } from '../components/logros/EditorLogros';
import { LogroEventoRepository } from '../database/LogroEventoRepository';
import {
  calcularCambiosLogros,
  logrosDeOrigen,
  type EventAchievement,
  type OrigenLogro,
} from '../domain/gamification/logrosEvento';
import { useLogrosEvento } from '../hooks/useLogrosEvento';
import { useMiembrosEvento } from '../hooks/useMiembrosEvento';
import { useMapData } from '../hooks/useMapData';
import { useAuth } from '../providers/AuthProvider';
import { useEventNotifications } from '../providers/NotificationProvider';

import { colores, fuentes } from '../theme';
interface StandDraft {
  id?: string;
  name: string;
  /** `stands.owner_id`: el expositor del stand (Spec 13). */
  ownerId: string | null;
  /** Expositor elegido en el selector: se guarda en el `users` local antes que el stand. */
  expositorElegido?: MiembroEvento;
  map_x: number | null;
  map_y: number | null;
  /** Spec 12: logros del stand en edición. */
  logros: BorradorLogroUi[];
  /** Spec 16: UID de la pegatina leída en un estand nuevo; se asigna al guardarlo. */
  etiquetaUid?: string | null;
  /** Spec 17: id que tendrá un estand nuevo, para que sus retos lo lleven desde el borrador. */
  nuevoId?: string;
  /** Spec 17: quiz y juego añadidos a un estand nuevo; se guardan al crearlo. */
  retosNuevos?: RetoStand[];
}

interface ZoneDraft {
  id?: string;
  name: string;
  maxCapacity: string;
  requiredRole: 'ATTENDEE' | 'VIP' | 'STAFF' | 'EXHIBITOR';
  area: MapAreaPoint[];
  /** Spec 12: logros de la sala en edición. */
  logros: BorradorLogroUi[];
}

/** Borradores del formulario a partir de los logros guardados del stand o la sala. */
function borradoresDeLogros(
  logros: readonly EventAchievement[],
  origen: OrigenLogro,
): BorradorLogroUi[] {
  return logrosDeOrigen(logros, origen).map((logro) => ({
    clave: logro.id,
    id: logro.id,
    nombre: logro.nombre,
    descripcion: logro.descripcion ?? '',
  }));
}

type PendingMapDelete =
  | { kind: 'stand'; item: Stand }
  | { kind: 'zone'; item: Zone };

export default function MapScreen() {
  const database = useSQLiteContext();
  const {
    snapshot,
    events,
    activeEventId,
    setActiveEventId,
    loading,
    error,
    syncError,
    syncStatus,
    isOffline,
    refresh,
  } = useMapData();
  const {
    notifications,
    unreadCount,
    permissionState,
    isOnline,
    canSimulate,
    error: notificationError,
    requestPermission,
    openSettings,
    markRead,
    markAllRead,
    simulateNotification,
  } = useEventNotifications();
  // Solo UX: la autorización real de escritura la impone RLS en Supabase.
  const { perfil } = useAuth();
  const { requestSync } = useSync();
  const [panning, setPanning] = useState(false);
  const [notificationCenterVisible, setNotificationCenterVisible] = useState(false);
  const [permissionRationaleVisible, setPermissionRationaleVisible] = useState(false);
  const [standDraft, setStandDraft] = useState<StandDraft | null>(null);
  const [placingStandLocation, setPlacingStandLocation] = useState(false);
  const [standFormError, setStandFormError] = useState<string | null>(null);
  const [zoneDraft, setZoneDraft] = useState<ZoneDraft | null>(null);
  const [placingZoneArea, setPlacingZoneArea] = useState(false);
  const [movingZoneVertexIndex, setMovingZoneVertexIndex] = useState<number | null>(null);
  const [zoneFormError, setZoneFormError] = useState<string | null>(null);
  const [savingZone, setSavingZone] = useState(false);
  const [savingStand, setSavingStand] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingMapDelete | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Spec 13 (TASK-48) y 17: quiz y juego del stand abierto en la ficha y tipo que se edita.
  const [retoDelStand, setRetoDelStand] = useState<{ standId: string; retos: RetoStand[] } | null>(null);
  const [editandoReto, setEditandoReto] = useState<TipoReto | null>(null);
  const [retoVersion, setRetoVersion] = useState(0);
  // Spec 12 (TASK-41): logros configurables del evento.
  const [logrosVersion, setLogrosVersion] = useState(0);
  const logrosEvento = useLogrosEvento(activeEventId, snapshot, logrosVersion);
  const lastUpdatedAt = snapshot?.last_synced_at ?? null;
  const mapStands = snapshot?.stands ?? [];
  const mapZones = snapshot?.zones ?? [];
  const activeEvent = events.find((event) => event.id === activeEventId) ?? null;
  const staff = activeEvent !== null && puedeGestionarEvento(perfil, activeEvent);
  const organizer = Boolean(
    activeEvent && perfil?.rol === 'ADMIN' && activeEvent.organizador_id === perfil.id,
  );
  const eventInPreparation = Boolean(
    activeEvent &&
      activeEvent.abierto_at === null &&
      activeEvent.finalizado_at === null &&
      activeEvent.deleted_at === null,
  );
  const standEnFicha = standDraft?.id ? (mapStands.find((stand) => stand.id === standDraft.id) ?? null) : null;
  const standEnFichaId = standEnFicha?.id ?? null;
  const retoEnFicha = retoDelStand && retoDelStand.standId === standEnFichaId ? retoDelStand : null;
  // Spec 17: en «Nuevo estand» el editor del reto trabaja sobre el borrador, sin SQLite.
  const nuevoStandId = standDraft && !standDraft.id ? (standDraft.nuevoId ?? null) : null;
  const borradorReto = useMemo(
    () =>
      editandoReto && nuevoStandId
        ? {
            standId: nuevoStandId,
            onCambiar: (reto: RetoStand | null) =>
              setStandDraft((draft) => {
                if (!draft) return draft;
                const otros = (draft.retosNuevos ?? []).filter((r) => r.tipo !== editandoReto);
                return { ...draft, retosNuevos: reto ? [...otros, reto] : otros };
              }),
          }
        : null,
    [editandoReto, nuevoStandId],
  );

  useEffect(() => {
    if (!standEnFichaId) return;
    let activo = true;
    new RetoRepository(database)
      .getRetosDeStand(standEnFichaId)
      .then((retos) => {
        if (activo) setRetoDelStand({ standId: standEnFichaId, retos });
      })
      .catch((lectura: unknown) => console.warn('No se pudo leer el reto del estand.', lectura));
    return () => {
      activo = false;
    };
  }, [database, standEnFichaId, retoVersion]);

  // Spec 13: miembros EXHIBITOR para el selector del stand; solo con la ficha abierta (requiere red).
  const miembrosEvento = useMiembrosEvento(staff && standDraft ? activeEventId : null);
  const expositores = expositoresDelEvento(miembrosEvento.miembros);
  const notificationZones = mapZones.map((occupancy) => occupancy.zone);
  const occupancyDataSource =
    syncStatus === 'realtime' && !isOffline ? 'realtime' : 'cache';
  const timestampLabel = getOccupancyFreshnessLabel(occupancyDataSource, lastUpdatedAt);

  const continuePermissionRequest = () => {
    setPermissionRationaleVisible(false);
    void requestPermission();
  };

  const startNewStand = () => {
    setStandFormError(null);
    setStandDraft({
      name: '',
      ownerId: null,
      map_x: null,
      map_y: null,
      logros: [],
      nuevoId: generateUuidV4(),
      retosNuevos: [],
    });
    setPlacingStandLocation(false);
  };

  const startEditingStand = (stand: Stand) => {
    setStandFormError(null);
    setStandDraft({
      id: stand.id,
      name: stand.name,
      ownerId: stand.owner_id ?? null,
      map_x: stand.map_x,
      map_y: stand.map_y,
      logros: borradoresDeLogros(logrosEvento, { tipo: 'STAND', id: stand.id }),
    });
    setPlacingStandLocation(false);
  };

  const cambiarEtiquetaNueva = useCallback((etiquetaUid: string | null) => {
    setStandDraft((draft) => (draft ? { ...draft, etiquetaUid } : draft));
  }, []);

  const saveStand = async () => {
    if (!standDraft || !activeEventId) {
      setStandFormError('Selecciona un evento antes de guardar el estand.');
      return;
    }

    setSavingStand(true);
    setStandFormError(null);
    try {
      const repository = new MapRepository(database);
      // Los logros se validan antes de guardar nada, para no dejar el stand a medias.
      const standId = standDraft.id ?? standDraft.nuevoId ?? generateUuidV4();
      const cambiosLogros = calcularCambiosLogros(
        logrosEvento,
        standDraft.logros,
        { tipo: 'STAND', id: standId },
        activeEventId,
        generateUuidV4,
      );
      // Spec 16: la pegatina leída en un estand nuevo se comprueba antes de crear nada.
      const etiquetas = new EtiquetaEstandRepository(database);
      const etiquetaUid = standDraft.id ? null : (standDraft.etiquetaUid ?? null);
      if (etiquetaUid) {
        const conflicto = await comprobarEtiquetaLibre(etiquetas, activeEventId, null, etiquetaUid);
        if (conflicto) throw new Error(describirAsignacion(conflicto).mensaje);
      }
      const elegido = standDraft.expositorElegido;
      if (elegido && elegido.userId === standDraft.ownerId) {
        if (!elegido.email) {
          throw new Error('No se pudo leer el correo del expositor. Vuelve a cargar la lista.');
        }
        await repository.guardarExpositorLocal(
          { id: elegido.userId, nombre: elegido.nombre, email: elegido.email },
          activeEventId,
        );
      }
      await createOrUpdateStand(
        // Spec 09b: el ADMIN organizador puede modificar lo mismo que el STAFF del evento.
        staff ? 'STAFF' : (perfil?.evento?.rol ?? 'ATTENDEE'),
        {
          id: standId,
          name: standDraft.name,
          owner_id: standDraft.ownerId,
          map_x: standDraft.map_x ?? Number.NaN,
          map_y: standDraft.map_y ?? Number.NaN,
          evento_id: activeEventId,
          creado_por: perfil?.id ?? null,
        },
        repository,
      );
      await new LogroEventoRepository(database).guardarCambios(cambiosLogros);
      // Spec 17: quiz y juego añadidos en «Nuevo estand» (ya validados por el editor).
      const retosNuevos = standDraft.id ? [] : (standDraft.retosNuevos ?? []);
      if (retosNuevos.length > 0) {
        const retos = new RetoRepository(database);
        for (const reto of retosNuevos) {
          await retos.guardarReto({ ...reto, standId }, activeEventId, perfil?.id ?? null);
        }
      }
      if (etiquetaUid) {
        const asignacion = await guardarEtiquetaEstandNuevo(
          { repositorio: etiquetas, now: systemClock.now, newId: generateUuidV4 },
          { eventoId: activeEventId, standId },
          etiquetaUid,
        );
        if (asignacion.resultado === 'ASIGNADA') requestSync();
      }
      setLogrosVersion((version) => version + 1);
      setStandDraft(null);
      setPlacingStandLocation(false);
      refresh();
    } catch (saveError: unknown) {
      setStandFormError(
        saveError instanceof Error ? saveError.message : 'No se pudo guardar el estand.',
      );
    } finally {
      setSavingStand(false);
    }
  };

  const startNewZone = () => {
    setZoneFormError(null);
    setZoneDraft({
      name: '',
      maxCapacity: '100',
      requiredRole: 'ATTENDEE',
      area: [],
      logros: [],
    });
    setPlacingZoneArea(false);
    setMovingZoneVertexIndex(null);
  };

  const startEditingZone = (zone: Zone) => {
    setZoneFormError(null);
    setZoneDraft({
      id: zone.id,
      name: zone.name,
      maxCapacity: String(zone.max_capacity),
      requiredRole: zone.required_role ?? 'ATTENDEE',
      area: zone.area ?? [],
      logros: borradoresDeLogros(logrosEvento, { tipo: 'SALA', id: zone.id }),
    });
    setPlacingZoneArea(false);
    setMovingZoneVertexIndex(null);
  };

  const saveZone = async () => {
    if (!zoneDraft || !activeEventId) {
      setZoneFormError('Selecciona un evento antes de guardar la sala.');
      return;
    }
    setSavingZone(true);
    setZoneFormError(null);
    try {
      const maxCapacity = Number(zoneDraft.maxCapacity);
      const actor: ZoneManagementActor = {
        userId: perfil?.id ?? null,
        globalRole: perfil?.rol ?? null,
        eventId: activeEvent?.id ?? null,
        eventRole: perfil?.evento?.rol ?? null,
        organizerId: activeEvent?.organizador_id ?? null,
        eventFinalizadoAt: activeEvent?.finalizado_at ?? null,
        eventDeletedAt: activeEvent?.deleted_at ?? null,
      };
      const zoneId = zoneDraft.id ?? generateUuidV4();
      const cambiosLogros = calcularCambiosLogros(
        logrosEvento,
        // Spec 17: una sala VIP no tiene logros; si pasa a VIP, se quitan los que tuviera.
        salaAdmiteLogrosYPegatina(zoneDraft.requiredRole) ? zoneDraft.logros : [],
        { tipo: 'SALA', id: zoneId },
        activeEventId,
        generateUuidV4,
      );
      await createOrUpdateZone(
        actor,
        {
          id: zoneId,
          name: zoneDraft.name,
          max_capacity: maxCapacity,
          required_role: zoneDraft.requiredRole,
          evento_id: activeEventId,
          area: zoneDraft.area,
        },
        new MapRepository(database),
      );
      await new LogroEventoRepository(database).guardarCambios(cambiosLogros);
      setLogrosVersion((version) => version + 1);
      setZoneDraft(null);
      setPlacingZoneArea(false);
      setMovingZoneVertexIndex(null);
      refresh();
    } catch (saveError: unknown) {
      setZoneFormError(
        saveError instanceof Error ? saveError.message : 'No se pudo guardar la sala.',
      );
    } finally {
      setSavingZone(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    if (isOffline) {
      setDeleteError('Necesitas conexión para borrar');
      return;
    }

    setDeleting(true);
    setDeleteError(null);
    try {
      const source = new SupabaseMapDataSource();
      const repository = new MapRepository(database);
      if (pendingDelete.kind === 'stand') {
        if (pendingDelete.item.sync_status === 'PENDING') {
          await source.upsertStands([pendingDelete.item]);
          await repository.markStandSynced(pendingDelete.item);
        }
        const deletedAt = await source.deleteStand(pendingDelete.item.id);
        await repository.markStandDeleted(pendingDelete.item.id, deletedAt);
      } else {
        if (pendingDelete.item.sync_status === 'PENDING') {
          await source.upsertZones([pendingDelete.item]);
          await repository.markZoneSynced(pendingDelete.item);
        }
        const deletedAt = await source.deleteZone(pendingDelete.item.id);
        await repository.markZoneDeleted(pendingDelete.item.id, deletedAt);
      }
      setPendingDelete(null);
      refresh();
    } catch (deleteFailure: unknown) {
      setDeleteError(
        deleteFailure instanceof Error
          ? deleteFailure.message
          : 'No se pudo borrar el elemento del mapa.',
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content} scrollEnabled={!panning}>
        <View style={styles.header}>
          <View>
            <Text style={styles.eyebrow}>YOUR WAY / RECINTO</Text>
            <Text style={styles.title}>Mapa y aforo</Text>
          </View>
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Abrir centro de avisos. ${unreadCount} sin leer`}
              onPress={() => setNotificationCenterVisible(true)}
              style={styles.bellButton}
            >
              <Text style={styles.bellIcon}>🔔</Text>
              {unreadCount > 0 ? (
                <View style={styles.unreadBadge}>
                  <Text style={styles.unreadBadgeText}>
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </Text>
                </View>
              ) : null}
            </Pressable>
            <View style={[styles.networkBadge, isOffline && styles.offlineBadge]}>
              <View style={[styles.networkDot, isOffline && styles.offlineDot]} />
              <Text style={[styles.networkLabel, isOffline && styles.offlineLabel]}>
                {isOffline
                  ? 'Sin conexión'
                  : syncStatus === 'syncing'
                    ? 'Sincronizando'
                    : 'Conectado'}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.selectorCard}>
          <Text style={styles.selectorLabel}>Evento activo</Text>
          <ScrollView
            horizontal
            contentContainerStyle={styles.selectorOptions}
            showsHorizontalScrollIndicator={false}
          >
            {events.map((event) => (
              <Pressable
                key={event.id}
                accessibilityRole="button"
                accessibilityLabel={`Evento ${event.titulo}`}
                accessibilityHint="Muestra en el plano los estands de este evento"
                accessibilityState={{ selected: activeEventId === event.id }}
                onPress={() => setActiveEventId(event.id)}
                style={[
                  styles.selectorOption,
                  activeEventId === event.id && styles.selectedSelectorOption,
                ]}
              >
                <Text
                  style={[
                    styles.selectorOptionText,
                    activeEventId === event.id && styles.selectedSelectorOptionText,
                  ]}
                >
                  {event.titulo}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          {staff ? (
            <View style={styles.managementButtons}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Añadir estand"
                accessibilityState={{ disabled: !activeEventId }}
                disabled={!activeEventId}
                onPress={startNewStand}
                style={[styles.addStandButton, !activeEventId && styles.disabledSyncButton]}
              >
                <Text style={styles.addStandButtonText}>＋ Añadir estand</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Añadir sala"
                accessibilityState={{ disabled: !activeEventId }}
                disabled={!activeEventId}
                onPress={startNewZone}
                style={[styles.addStandButton, !activeEventId && styles.disabledSyncButton]}
              >
                <Text style={styles.addStandButtonText}>＋ Añadir sala</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {standDraft ? (
          <View style={styles.standForm}>
            <Text style={styles.standFormTitle}>
              {standDraft.id ? 'Editar estand' : 'Nuevo estand'}
            </Text>
            <TextInput
              accessibilityLabel="Nombre del estand"
              maxLength={100}
              onChangeText={(name) => setStandDraft((draft) => draft ? { ...draft, name } : draft)}
              placeholder="Nombre del estand"
              style={styles.standInput}
              value={standDraft.name}
            />
            <SelectorExpositor
              conectado={miembrosEvento.conectado}
              cargando={miembrosEvento.cargando}
              error={miembrosEvento.error}
              expositores={expositores}
              valor={standDraft.ownerId}
              onCambiar={(expositor) =>
                setStandDraft((draft) =>
                  draft
                    ? { ...draft, ownerId: expositor?.userId ?? null, expositorElegido: expositor ?? undefined }
                    : draft,
                )
              }
              onReintentar={miembrosEvento.recargar}
            />
            {/* Spec 17: quiz y juego del estand; en uno nuevo se guardan al crearlo. */}
            {standEnFicha ? (
              <RetosDelEstand
                retos={retoEnFicha ? retoEnFicha.retos : null}
                standName={standEnFicha.name}
                puedeEditar={puedeEditarReto(perfil, standEnFicha)}
                onEditar={setEditandoReto}
              />
            ) : standDraft.id ? null : (
              <RetosDelEstand
                retos={standDraft.retosNuevos ?? []}
                standName={standDraft.name.trim() || 'el estand nuevo'}
                puedeEditar={staff}
                onEditar={setEditandoReto}
              />
            )}
            {/* Spec 16: pegatina NFC que leen los asistentes para sellar (solo quien gestiona); en un
                estand nuevo se lee aquí y se asigna al guardarlo. */}
            {staff && activeEventId ? (
              standEnFicha ? (
                <EtiquetaNfcEstand key={standEnFicha.id} eventoId={activeEventId} standId={standEnFicha.id} />
              ) : standDraft.id ? null : (
                <EtiquetaNfcEstandNuevo
                  eventoId={activeEventId}
                  uid={standDraft.etiquetaUid ?? null}
                  onCambiar={cambiarEtiquetaNueva}
                />
              )
            ) : null}
            {/* Spec 17: un estand dentro de una sala VIP no tiene logros. */}
            {estandEnSalaVip(standDraft, mapZones.map((ocupacion) => ocupacion.zone)) ? (
              <Text style={styles.coordinateLabel}>Los estands de una sala VIP no tienen logros.</Text>
            ) : (
              <EditorLogros
                logros={standDraft.logros}
                onCambiar={(logros) => setStandDraft((draft) => (draft ? { ...draft, logros } : draft))}
              />
            )}
            <Text style={styles.coordinateLabel}>
              Ubicación:{' '}
              {standDraft.map_x === null || standDraft.map_y === null
                ? 'sin seleccionar'
                : `${standDraft.map_x.toFixed(2)}, ${standDraft.map_y.toFixed(2)}`}
            </Text>
            <View style={styles.standFormActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  placingStandLocation ? 'Cancelar la elección de ubicación' : 'Elegir ubicación en el plano'
                }
                accessibilityHint="Después, toca el plano en el punto donde estará el estand"
                onPress={() => setPlacingStandLocation((placing) => !placing)}
                style={[
                  styles.locationButton,
                  placingStandLocation && styles.locationButtonActive,
                ]}
              >
                <Text style={styles.locationButtonText}>
                  {placingStandLocation ? 'Toca el plano…' : 'Elegir ubicación en el plano'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Guardar estand"
                accessibilityState={{ disabled: savingStand, busy: savingStand }}
                disabled={savingStand}
                onPress={() => void saveStand()}
                style={[styles.saveStandButton, savingStand && styles.disabledSyncButton]}
              >
                <Text style={styles.saveStandText}>
                  {savingStand ? 'Guardando…' : 'Guardar'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancelar la edición del estand"
                onPress={() => {
                  setStandDraft(null);
                  setPlacingStandLocation(false);
                  setStandFormError(null);
                }}
                style={styles.cancelStandButton}
              >
                <Text style={styles.cancelStandText}>Cancelar</Text>
              </Pressable>
            </View>
            {standFormError ? <Text style={styles.standFormError}>{standFormError}</Text> : null}
          </View>
        ) : null}

        {zoneDraft ? (
          <View style={styles.standForm}>
            <Text style={styles.standFormTitle}>
              {zoneDraft.id ? 'Editar sala' : 'Nueva sala'}
            </Text>
            <TextInput
              accessibilityLabel="Nombre de la sala"
              maxLength={100}
              onChangeText={(name) => setZoneDraft((draft) => draft ? { ...draft, name } : draft)}
              placeholder="Nombre de la sala"
              style={styles.standInput}
              value={zoneDraft.name}
            />
            <TextInput
              accessibilityLabel="Aforo máximo"
              keyboardType="number-pad"
              onChangeText={(maxCapacity) =>
                setZoneDraft((draft) => draft ? { ...draft, maxCapacity } : draft)
              }
              placeholder="Aforo máximo"
              style={styles.standInput}
              value={zoneDraft.maxCapacity}
            />
            <Text style={styles.coordinateLabel}>
              Rol requerido: {zoneDraft.requiredRole}
            </Text>
            <View style={styles.standFormActions}>
              {(['ATTENDEE', 'VIP', 'STAFF', 'EXHIBITOR'] as const).map((role) => (
                <Pressable
                  key={role}
                  accessibilityRole="button"
                  accessibilityLabel={`Rol requerido ${role}`}
                  onPress={() => setZoneDraft((draft) => draft ? { ...draft, requiredRole: role } : draft)}
                  style={[
                    styles.locationButton,
                    zoneDraft.requiredRole === role && styles.locationButtonActive,
                  ]}
                >
                  <Text style={styles.locationButtonText}>{role}</Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.standFormActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  placingZoneArea
                    ? 'Terminar de dibujar el área de la sala'
                    : zoneDraft.area.length === 0
                      ? 'Dibujar área de la sala'
                      : 'Añadir vértices al área de la sala'
                }
                accessibilityHint="Toca entre 3 y 20 puntos en el plano para definir la forma de la sala"
                onPress={() => {
                  setMovingZoneVertexIndex(null);
                  setPlacingZoneArea((placing) => !placing);
                }}
                style={[styles.locationButton, placingZoneArea && styles.locationButtonActive]}
              >
                <Text style={styles.locationButtonText}>
                  {placingZoneArea
                    ? 'Terminar dibujo'
                    : zoneDraft.area.length === 0
                      ? 'Dibujar área de la sala'
                      : 'Añadir vértices'}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Deshacer último punto del área"
                disabled={zoneDraft.area.length === 0}
                onPress={() =>
                  setZoneDraft((draft) =>
                    draft ? { ...draft, area: draft.area.slice(0, -1) } : draft,
                  )
                }
                style={styles.locationButton}
              >
                <Text style={styles.locationButtonText}>Deshacer punto</Text>
              </Pressable>
              {zoneDraft.id ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Redibujar el área de la sala"
                  onPress={() => {
                    setZoneDraft((draft) => (draft ? { ...draft, area: [] } : draft));
                    setPlacingZoneArea(true);
                  }}
                  style={styles.locationButton}
                >
                  <Text style={styles.locationButtonText}>Redibujar área</Text>
                </Pressable>
              ) : null}
            </View>
            <Text style={styles.coordinateLabel}>
              Área de la sala: {zoneDraft.area.length} puntos (mínimo 3, máximo 20)
            </Text>
            {placingZoneArea ? (
              <Text style={styles.coordinateLabel} accessibilityLiveRegion="polite">
                {movingZoneVertexIndex === null
                  ? 'Toca el plano para añadir un punto.'
                  : `Toca el plano para mover el punto ${movingZoneVertexIndex + 1}.`}
              </Text>
            ) : null}
            {zoneDraft.area.map((point, index) => (
              <View key={`zone-point-${index}`} style={styles.standFormActions}>
                <Text style={styles.coordinateLabel}>
                  Punto {index + 1}: {point.x.toFixed(2)}, {point.y.toFixed(2)}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Mover vértice ${index + 1} de la sala`}
                  onPress={() => {
                    setMovingZoneVertexIndex(index);
                    setPlacingZoneArea(true);
                  }}
                  style={styles.locationButton}
                >
                  <Text style={styles.locationButtonText}>Mover</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Eliminar vértice ${index + 1} de la sala`}
                  onPress={() =>
                    setZoneDraft((draft) =>
                      draft
                        ? { ...draft, area: draft.area.filter((_item, pointIndex) => pointIndex !== index) }
                        : draft,
                    )
                  }
                  style={styles.locationButton}
                >
                  <Text style={styles.locationButtonText}>Eliminar</Text>
                </Pressable>
              </View>
            ))}
            {salaAdmiteLogrosYPegatina(zoneDraft.requiredRole) ? (
              <>
                {/* Spec 17: pegatina NFC de la sala; el asistente la escanea para sus logros. Solo
                    en una sala ya guardada (la FK local de `nfc_tags.zone_id` exige que exista). */}
                {staff && activeEventId && zoneDraft.id ? (
                  <EtiquetaNfcEstand
                    key={zoneDraft.id}
                    eventoId={activeEventId}
                    standId={zoneDraft.id}
                    tipo="SALA"
                  />
                ) : null}
                <EditorLogros
                  logros={zoneDraft.logros}
                  onCambiar={(logros) => setZoneDraft((draft) => (draft ? { ...draft, logros } : draft))}
                />
              </>
            ) : (
              <Text style={styles.coordinateLabel}>Las salas VIP no tienen logros ni pegatina NFC.</Text>
            )}
            <View style={styles.standFormActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Guardar sala"
                accessibilityState={{ disabled: savingZone, busy: savingZone }}
                disabled={savingZone}
                onPress={() => void saveZone()}
                style={[styles.saveStandButton, savingZone && styles.disabledSyncButton]}
              >
                <Text style={styles.saveStandText}>{savingZone ? 'Guardando…' : 'Guardar'}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancelar la edición de la sala"
                onPress={() => {
                  setZoneDraft(null);
                  setPlacingZoneArea(false);
                  setMovingZoneVertexIndex(null);
                  setZoneFormError(null);
                }}
                style={styles.cancelStandButton}
              >
                <Text style={styles.cancelStandText}>Cancelar</Text>
              </Pressable>
            </View>
            {zoneFormError ? <Text style={styles.standFormError}>{zoneFormError}</Text> : null}
          </View>
        ) : null}

        <Text style={styles.syncLabel}>
          {timestampLabel}
          {occupancyDataSource === 'cache'
            ? ' · último dato conocido, no es tiempo real'
            : ''}
        </Text>

        <EventMapCanvas
          stands={mapStands}
          zones={mapZones}
          mapImageUri={activeEvent?.mapa_local_uri ?? null}
          logros={logrosEvento}
          occupancyDataSource={occupancyDataSource}
          lastUpdatedAt={lastUpdatedAt}
          loading={loading}
          onPanningChange={setPanning}
          managementMode={staff}
          placingStandLocation={placingStandLocation}
          placingZoneArea={placingZoneArea}
          previewZoneArea={zoneDraft?.area ?? []}
          previewCoordinates={
            standDraft?.map_x != null && standDraft.map_y != null
                ? { map_x: standDraft.map_x, map_y: standDraft.map_y }
                : null
          }
          onEditStand={startEditingStand}
          onEditZone={startEditingZone}
          canDeleteStand={(stand) =>
            eventInPreparation &&
            (organizer || (staff && stand.creado_por === perfil?.id))
          }
          canDeleteZone={(zone) =>
            eventInPreparation &&
            (organizer || (staff && zone.creado_por === perfil?.id))
          }
          onDeleteStand={(stand) => {
            setDeleteError(null);
            setPendingDelete({ kind: 'stand', item: stand });
          }}
          onDeleteZone={(zone) => {
            setDeleteError(null);
            setPendingDelete({ kind: 'zone', item: zone });
          }}
          onMapCoordinateSelect={(coordinates) => {
            if (placingZoneArea) {
              if (movingZoneVertexIndex !== null) {
                setZoneDraft((draft) =>
                  draft
                    ? {
                        ...draft,
                        area: draft.area.map((point, index) =>
                          index === movingZoneVertexIndex
                            ? { x: coordinates.map_x, y: coordinates.map_y }
                            : point,
                        ),
                      }
                    : draft,
                );
                setMovingZoneVertexIndex(null);
                setPlacingZoneArea(false);
                return;
              }
              if ((zoneDraft?.area.length ?? 20) >= 20) {
                setZoneFormError('La sala no puede tener más de 20 puntos.');
                setPlacingZoneArea(false);
                return;
              }
              setZoneDraft((draft) =>
                draft
                  ? { ...draft, area: [...draft.area, { x: coordinates.map_x, y: coordinates.map_y }] }
                  : draft,
              );
              return;
            }
            setStandDraft((draft) =>
              draft ? { ...draft, map_x: coordinates.map_x, map_y: coordinates.map_y } : draft,
            );
            setPlacingStandLocation(false);
          }}
        />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sincronizar ahora el mapa y el aforo"
          accessibilityState={{ disabled: syncStatus === 'syncing' }}
          disabled={syncStatus === 'syncing'}
          onPress={refresh}
          style={[
            styles.syncButton,
            syncStatus === 'syncing' && styles.disabledSyncButton,
          ]}
        >
          <Text style={styles.syncButtonText}>
            {syncStatus === 'syncing' ? 'Sincronizando mapa y aforo…' : 'Sincronizar ahora'}
          </Text>
        </Pressable>

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reintentar la carga del mapa"
              onPress={refresh}
              style={styles.retryButton}
            >
              <Text style={styles.retryText}>Reintentar</Text>
            </Pressable>
          </View>
        ) : null}
        {syncError ? (
          <View style={styles.syncErrorCard}>
            <Text style={styles.syncErrorText}>{syncError}</Text>
          </View>
        ) : null}

        <View style={styles.notificationCard}>
          <View style={styles.notificationHeader}>
            <View style={styles.notificationCopy}>
              <Text style={styles.sectionTitle}>Avisos del evento</Text>
              <Text style={styles.sectionSubtitle}>
                Organización, cambios de horario y alertas de aforo.
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Ver avisos del evento. ${unreadCount} sin leer`}
              onPress={() => setNotificationCenterVisible(true)}
              style={styles.viewNotificationsButton}
            >
              <Text style={styles.viewNotificationsText}>
                Ver avisos{unreadCount > 0 ? ` (${unreadCount})` : ''}
              </Text>
            </Pressable>
          </View>

          <Text style={styles.permissionHint}>
            Los avisos ya recibidos quedan guardados y se pueden consultar sin conexión.
            {!isOnline ? ' No se reciben ni simulan avisos nuevos en modo offline.' : ''}
          </Text>

          {permissionState === 'granted' ? (
            <Text style={styles.permissionEnabled}>Notificaciones del sistema activas.</Text>
          ) : permissionState === 'denied' ? (
            <View>
              <Text style={styles.warningText}>
                Las notificaciones del sistema están desactivadas. Los avisos in-app y el historial
                siguen disponibles.
              </Text>
              <View style={styles.permissionActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Volver a pedir permiso de notificaciones"
                  onPress={() => setPermissionRationaleVisible(true)}
                  style={styles.enableButton}
                >
                  <Text style={styles.enableButtonText}>Reintentar</Text>
                </Pressable>
                {Platform.OS !== 'web' ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Abrir los ajustes del sistema"
                    onPress={() => void openSettings()}
                    style={styles.settingsButton}
                  >
                    <Text style={styles.settingsButtonText}>Abrir ajustes</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : permissionState === 'unavailable' ? (
            <Text style={styles.warningText}>
              Las notificaciones del sistema no están disponibles en esta plataforma; los avisos
              in-app siguen funcionando.
            </Text>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Activar avisos del sistema"
              onPress={() => setPermissionRationaleVisible(true)}
              style={styles.enableButton}
            >
              <Text style={styles.enableButtonText}>Activar avisos del sistema</Text>
            </Pressable>
          )}
          {notificationError ? <Text style={styles.warningText}>{notificationError}</Text> : null}
        </View>

      </ScrollView>

      <NotificationCenter
        visible={notificationCenterVisible}
        notifications={notifications}
        zones={notificationZones}
        unreadCount={unreadCount}
        isOnline={isOnline}
        canSimulate={canSimulate}
        permissionState={permissionState}
        error={notificationError}
        onClose={() => setNotificationCenterVisible(false)}
        onMarkRead={markRead}
        onMarkAllRead={markAllRead}
        onSimulate={simulateNotification}
      />

      <Modal
        animationType="fade"
        onRequestClose={() => {
          if (!deleting) {
            setPendingDelete(null);
            setDeleteError(null);
          }
        }}
        transparent
        visible={pendingDelete !== null}
      >
        <View style={styles.rationaleBackdrop}>
          <View style={styles.rationaleCard}>
            <Text style={styles.rationaleTitle}>¿Borrar este elemento?</Text>
            <Text style={styles.rationaleText}>
              {pendingDelete?.kind === 'stand'
                ? `Se borrará el estand «${pendingDelete.item.name}».`
                : pendingDelete
                  ? `Se borrará la sala «${pendingDelete.item.name}» y sus stands quedarán sueltos.`
                  : ''}
            </Text>
            {deleteError ? (
              <Text accessibilityRole="alert" style={styles.standFormError}>
                {deleteError}
              </Text>
            ) : null}
            <View style={styles.rationaleActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancelar el borrado"
                disabled={deleting}
                onPress={() => {
                  setPendingDelete(null);
                  setDeleteError(null);
                }}
                style={styles.cancelButton}
              >
                <Text style={styles.cancelButtonText}>Cancelar</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Confirmar borrado"
                accessibilityState={{ disabled: deleting, busy: deleting }}
                disabled={deleting}
                onPress={() => void confirmDelete()}
                style={styles.enableButton}
              >
                <Text style={styles.enableButtonText}>{deleting ? 'Borrando…' : 'Borrar'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        animationType="fade"
        onRequestClose={() => setPermissionRationaleVisible(false)}
        transparent
        visible={permissionRationaleVisible}
      >
        <View style={styles.rationaleBackdrop}>
          <View style={styles.rationaleCard}>
            <Text style={styles.rationaleTitle}>¿Para qué sirven los avisos?</Text>
            <Text style={styles.rationaleText}>
              Te informan de comunicaciones de la organización, cambios de horario y alertas de
              aforo. El permiso permite mostrar notificaciones del sistema cuando la app está en
              segundo plano. Los avisos in-app y el historial seguirán disponibles si lo deniegas.
            </Text>
            <View style={styles.rationaleActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ahora no activar las notificaciones"
                onPress={() => setPermissionRationaleVisible(false)}
                style={styles.cancelButton}
              >
                <Text style={styles.cancelButtonText}>Ahora no</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Continuar y pedir permiso de notificaciones"
                onPress={continuePermissionRequest}
                style={styles.enableButton}
              >
                <Text style={styles.enableButtonText}>Continuar</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      <EditorRetoModal
        stand={editandoReto && !borradorReto ? standEnFicha : null}
        tipo={editandoReto ?? 'CUESTIONARIO'}
        reto={
          (borradorReto ? standDraft?.retosNuevos : retoEnFicha?.retos)?.find((reto) => reto.tipo === editandoReto) ??
          null
        }
        borrador={borradorReto}
        onCerrar={() => setEditandoReto(null)}
        onCambiado={() => {
          setRetoVersion((version) => version + 1);
          // Sincroniza el mapa: sube el reto PENDING si hay red.
          refresh();
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colores.superficieAlta },
  content: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 30 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 70,
  },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  selectorCard: {
    backgroundColor: colores.superficie,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colores.bordeControl,
    padding: 12,
    marginTop: 10,
    marginBottom: 8,
  },
  selectorLabel: { color: colores.textoSuave, fontSize: 10, fontWeight: '700' },
  selectorOptions: { gap: 7, paddingVertical: 8 },
  selectorOption: {
    borderColor: colores.bordeControl,
    borderWidth: 1,
    borderRadius: 2,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  selectedSelectorOption: { backgroundColor: colores.superficieAlta, borderColor: colores.primario },
  selectorOptionText: { color: colores.textoSuave, fontSize: 11, fontWeight: '600' },
  selectedSelectorOptionText: { color: colores.primario, fontWeight: '700' },
  managementButtons: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  addStandButton: {
    alignSelf: 'flex-start',
    marginTop: 10,
    backgroundColor: colores.primario,
    borderRadius: 2,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  addStandButtonText: { color: colores.sobreNeon, fontSize: 11, fontFamily: fuentes.pixel },
  standForm: {
    backgroundColor: colores.superficie,
    borderColor: colores.borde,
    borderWidth: 1,
    borderRadius: 2,
    padding: 13,
    marginBottom: 12,
  },
  standFormTitle: { color: colores.texto, fontSize: 14, fontWeight: '700', marginBottom: 8 },
  standInput: {
    color: colores.texto,
    backgroundColor: colores.superficieAlta,
    borderColor: colores.bordeControl,
    borderWidth: 1,
    borderRadius: 2,
    fontSize: 12,
    marginTop: 7,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  coordinateLabel: { color: colores.textoSuave, fontSize: 11, marginTop: 9 },
  retoFicha: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 6 },
  standFormActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7, marginTop: 10 },
  locationButton: {
    backgroundColor: colores.superficieAlta,
    borderRadius: 2,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  locationButtonActive: { backgroundColor: colores.aviso },
  locationButtonText: { color: colores.aviso, fontSize: 10, fontFamily: fuentes.pixel },
  saveStandButton: { backgroundColor: colores.primario, borderRadius: 2, paddingHorizontal: 12, paddingVertical: 9 },
  saveStandText: { color: colores.sobreNeon, fontSize: 10, fontWeight: '700' },
  cancelStandButton: { paddingHorizontal: 8, paddingVertical: 9 },
  cancelStandText: { color: colores.textoSuave, fontSize: 10, fontWeight: '700' },
  standFormError: { color: colores.peligro, fontSize: 11, lineHeight: 16, marginTop: 8 },
  eyebrow: { color: colores.textoSuave, fontSize: 10, fontWeight: '700', letterSpacing: 0.7 },
  title: { color: colores.texto, fontSize: 22, fontFamily: fuentes.pixel, marginTop: 4 },
  bellButton: {
    alignItems: 'center',
    backgroundColor: colores.superficie,
    borderColor: colores.bordeControl,
    borderRadius: 18,
    borderWidth: 1,
    height: 38,
    justifyContent: 'center',
    width: 42,
  },
  bellIcon: { fontSize: 17, color: colores.texto },
  unreadBadge: {
    position: 'absolute',
    right: -5,
    top: -5,
    minWidth: 17,
    height: 17,
    borderRadius: 2,
    backgroundColor: colores.peligro,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  unreadBadgeText: { color: colores.sobreNeon, fontSize: 8, fontWeight: '700' },
  networkBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colores.superficieAlta,
    borderRadius: 2,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  offlineBadge: { backgroundColor: colores.superficieAlta },
  networkDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colores.primario, marginRight: 5 },
  offlineDot: { backgroundColor: colores.aviso },
  networkLabel: { color: colores.primario, fontSize: 10, fontWeight: '600' },
  offlineLabel: { color: colores.aviso },
  syncLabel: { color: colores.textoSuave, fontSize: 11, marginTop: 4, marginBottom: 16 },
  syncButton: {
    alignSelf: 'flex-start',
    backgroundColor: colores.primario,
    borderRadius: 2,
    marginBottom: 12,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  disabledSyncButton: { backgroundColor: colores.bordeControl },
  syncButtonText: { color: colores.sobreNeon, fontSize: 11, fontFamily: fuentes.pixel },
  sectionTitle: { color: colores.texto, fontSize: 17, fontFamily: fuentes.pixel },
  sectionSubtitle: { color: colores.textoSuave, fontSize: 11, marginTop: 3 },
  errorCard: {
    borderLeftWidth: 3,
    borderLeftColor: colores.peligro,
    backgroundColor: colores.superficieAlta,
    padding: 12,
    marginTop: 12,
  },
  errorText: { color: colores.peligro, fontSize: 12 },
  retryButton: { alignSelf: 'flex-start', marginTop: 8 },
  retryText: { color: colores.peligro, fontSize: 12, fontWeight: '700' },
  syncErrorCard: {
    backgroundColor: colores.superficieAlta,
    borderLeftColor: colores.aviso,
    borderLeftWidth: 3,
    marginTop: 8,
    padding: 11,
  },
  syncErrorText: { color: colores.aviso, fontSize: 11, lineHeight: 16 },
  notificationCard: {
    padding: 15,
    backgroundColor: colores.superficie,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colores.bordeControl,
    marginTop: 4,
  },
  notificationHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  notificationCopy: { flex: 1 },
  viewNotificationsButton: {
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 2,
    backgroundColor: colores.superficieAlta,
  },
  viewNotificationsText: { color: colores.primario, fontSize: 11, fontWeight: '700' },
  permissionEnabled: { color: colores.primario, fontSize: 11, fontWeight: '700', marginTop: 8 },
  permissionHint: { color: colores.textoSuave, fontSize: 10, lineHeight: 15, marginTop: 9 },
  warningText: { color: colores.aviso, fontSize: 11, lineHeight: 16, marginTop: 8 },
  permissionActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  enableButton: {
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 2,
    backgroundColor: colores.primario,
  },
  enableButtonText: { color: colores.sobreNeon, fontSize: 11, fontFamily: fuentes.pixel },
  settingsButton: {
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 2,
    borderColor: colores.borde,
    borderWidth: 1,
  },
  settingsButtonText: { color: colores.textoSuave, fontSize: 11, fontFamily: fuentes.pixel },
  rationaleBackdrop: {
    flex: 1,
    justifyContent: 'center',
    backgroundColor: 'rgba(13, 35, 31, 0.5)',
    padding: 22,
  },
  rationaleCard: { backgroundColor: colores.superficie, borderRadius: 2, padding: 18 },
  rationaleTitle: { color: colores.texto, fontSize: 18, fontFamily: fuentes.pixel },
  rationaleText: { color: colores.textoSuave, fontSize: 13, lineHeight: 20, marginTop: 9 },
  rationaleActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 9, marginTop: 18 },
  cancelButton: { borderRadius: 2, paddingHorizontal: 12, paddingVertical: 9 },
  cancelButtonText: { color: colores.textoSuave, fontSize: 11, fontFamily: fuentes.pixel },
});
