import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import * as Notifications from 'expo-notifications';
import * as Linking from 'expo-linking';
import { useNetworkState } from 'expo-network';
import { NotificationRepository } from '../database/NotificationRepository';
import {
  acceptIncomingEventNotification,
  createDemoEventNotification,
  filterAndSortEventNotifications,
  type EventNotification,
  type EventNotificationType,
} from '../domain/notifications/eventNotification';
import type {
  CapacityAlertZone,
  CapacityThresholdCrossing,
} from '../domain/map/evaluateCapacityThresholdCrossing';
import { supabase, ensureSession } from '../lib/supabase';
import { useAuth } from './AuthProvider';

import { colores } from '../theme';
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
}

export type NotificationPermissionState = 'unknown' | 'granted' | 'denied' | 'unavailable';

interface NotificationContextValue {
  notifications: EventNotification[];
  unreadCount: number;
  banner: EventNotification | null;
  permissionState: NotificationPermissionState;
  isOnline: boolean;
  canSimulate: boolean;
  error: string | null;
  requestPermission: () => Promise<boolean>;
  openSettings: () => Promise<void>;
  dismissBanner: () => void;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
  publishAlert: (crossing: CapacityThresholdCrossing, zone: CapacityAlertZone) => Promise<void>;
  simulateNotification: (
    type: EventNotificationType,
    relatedZoneId?: string | null,
  ) => Promise<boolean>;
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

export function NotificationProvider({ children }: PropsWithChildren) {
  const database = useSQLiteContext();
  const { perfil, estado } = useAuth();
  const perfilId = perfil?.id ?? null;
  const networkState = useNetworkState();
  // `null` sin SafeAreaProvider (tests): entonces el aviso solo se separa por la cabecera.
  const safeArea = useContext(SafeAreaInsetsContext);
  const isOnline =
    networkState.isConnected === true && networkState.isInternetReachable !== false;
  const [notifications, setNotifications] = useState<EventNotification[]>([]);
  const [banner, setBanner] = useState<EventNotification | null>(null);
  const [permissionState, setPermissionState] = useState<NotificationPermissionState>(
    Platform.OS === 'web' ? 'unavailable' : 'unknown',
  );
  const [error, setError] = useState<string | null>(null);
  const knownIds = useRef(new Set<string>());

  const storeNotification = useCallback(
    async (notification: EventNotification) => {
      if (knownIds.current.has(notification.id)) {
        return;
      }

      knownIds.current.add(notification.id);
      try {
        await new NotificationRepository(database).save(notification);
      } catch (saveError: unknown) {
        knownIds.current.delete(notification.id);
        throw saveError;
      }

      setNotifications((current) =>
        filterAndSortEventNotifications([
          notification,
          ...current.filter((saved) => saved.id !== notification.id),
        ]),
      );
      setBanner(notification);
      setError(null);
    },
    [database],
  );

  const receiveNotificationData = useCallback(
    async (data: unknown) => {
      const notification = acceptIncomingEventNotification(data, isOnline);
      if (notification) {
        await storeNotification(notification);
      }
    },
    [isOnline, storeNotification],
  );

  useEffect(() => {
    let active = true;
    const repository = new NotificationRepository(database);

    void repository
      .getLatest()
      .then((savedNotifications) => {
        if (active) {
          savedNotifications.forEach((notification) => knownIds.current.add(notification.id));
          setNotifications((current) =>
            filterAndSortEventNotifications([
              ...savedNotifications,
              ...current.filter(
                (notification) =>
                  !savedNotifications.some((saved) => saved.id === notification.id),
              ),
            ]),
          );
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(errorMessage(loadError, 'No se pudieron cargar los avisos guardados.'));
        }
      });

    if (Platform.OS === 'web') {
      return () => {
        active = false;
      };
    }

    void Notifications.getPermissionsAsync()
      .then(({ status }) => {
        if (active) {
          setPermissionState(
            status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'unknown',
          );
          if (status === 'granted' && perfil?.id) {
            void registerExpoPushToken(perfil.id).catch((tokenError: unknown) => {
              setError(errorMessage(tokenError, 'No se pudo registrar el token de notificaciones.'));
            });
          }
        }
      })
      .catch((permissionError: unknown) => {
        if (active) {
          setError(errorMessage(permissionError, 'No se pudo consultar el permiso de notificaciones.'));
        }
      });

    const receivedSubscription = Notifications.addNotificationReceivedListener((notification) => {
      void receiveNotificationData(notification.request.content.data).catch(
        (receiveError: unknown) => {
          setError(errorMessage(receiveError, 'No se pudo guardar el aviso recibido.'));
        },
      );
    });
    const responseSubscription = Notifications.addNotificationResponseReceivedListener(
      (response) => {
        void receiveNotificationData(response.notification.request.content.data).catch(
          (receiveError: unknown) => {
            setError(errorMessage(receiveError, 'No se pudo guardar el aviso abierto.'));
          },
        );
      },
    );

    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) {
          return receiveNotificationData(response.notification.request.content.data);
        }
        return undefined;
      })
      .catch((receiveError: unknown) => {
        if (active) {
          setError(errorMessage(receiveError, 'No se pudo recuperar el aviso abierto.'));
        }
      });

    return () => {
      active = false;
      receivedSubscription.remove();
      responseSubscription.remove();
    };
  }, [database, perfil?.id, receiveNotificationData]);

  useEffect(() => {
    if (!isOnline || estado !== 'con-sesion' || !perfil) {
      return;
    }

    let active = true;
    const channel = supabase
      .channel(`notifications-${perfil.id}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications' },
        (payload: { new?: unknown }) => {
          const row = payload.new;
          if (!isRecord(row)) return;
          if (
            row.recipient_user_id !== null &&
            row.recipient_user_id !== undefined &&
            row.recipient_user_id !== perfil.id
          ) {
            return;
          }
          if (
            typeof row.id !== 'string' ||
            typeof row.type !== 'string' ||
            typeof row.title !== 'string' ||
            typeof row.content !== 'string'
          ) {
            return;
          }
          void receiveNotificationData({
            id: row.id,
            type: row.type,
            title: row.title,
            content: row.content,
            related_zone_id: typeof row.related_zone_id === 'string'
              ? row.related_zone_id
              : null,
            received_at: typeof row.created_at === 'string'
              ? row.created_at
              : new Date().toISOString(),
            is_read: false,
          }).catch((receiveError: unknown) => {
            if (active) setError(errorMessage(receiveError, 'No se pudo guardar el aviso recibido.'));
          });
        },
      );

    void channel.subscribe();
    void (async () => {
      try {
        if (!(await ensureSession())) return;
        const { data, error } = await supabase
          .from('notifications')
          .select('id, type, title, content, related_zone_id, created_at')
          .or(`recipient_user_id.is.null,recipient_user_id.eq.${perfil.id}`)
          .is('deleted_at', null)
          .order('created_at', { ascending: false })
          .limit(100);
        if (error) throw error;
        if (!Array.isArray(data) || !active) return;
        for (const row of data) {
          if (!isRecord(row)) continue;
          if (typeof row.id !== 'string' || typeof row.type !== 'string' ||
              typeof row.title !== 'string' || typeof row.content !== 'string') continue;
          await receiveNotificationData({
            id: row.id,
            type: row.type,
            title: row.title,
            content: row.content,
            related_zone_id: typeof row.related_zone_id === 'string' ? row.related_zone_id : null,
            received_at: typeof row.created_at === 'string'
              ? row.created_at
              : new Date().toISOString(),
            is_read: false,
          });
        }
      } catch (loadError: unknown) {
        if (active) setError(errorMessage(loadError, 'No se pudieron cargar los avisos remotos.'));
      }
    })();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [isOnline, estado, perfil, receiveNotificationData]);

  const requestPermission = useCallback(async () => {
    if (Platform.OS === 'web') {
      setPermissionState('unavailable');
      return false;
    }

    try {
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('default', {
          name: 'Avisos de Your Way',
          importance: 4,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: colores.primario,
        });
      }
      const current = await Notifications.getPermissionsAsync();
      const result =
        current.status === 'granted' ? current : await Notifications.requestPermissionsAsync();
      const granted = result.status === 'granted';
      setPermissionState(granted ? 'granted' : 'denied');
      if (granted) {
        void registerExpoPushToken(perfilId).catch((tokenError: unknown) => {
          setError(errorMessage(tokenError, 'No se pudo registrar el token de notificaciones.'));
        });
      }
      setError(null);
      return granted;
    } catch (permissionError: unknown) {
      setPermissionState('unknown');
      setError(errorMessage(permissionError, 'No se pudo activar el permiso de notificaciones.'));
      return false;
    }
  }, [perfilId]);

  const openSettings = useCallback(async () => {
    try {
      await Linking.openSettings();
    } catch (settingsError: unknown) {
      setError(errorMessage(settingsError, 'No se pudieron abrir los ajustes del sistema.'));
    }
  }, []);

  const markRead = useCallback(
    async (id: string) => {
      try {
        await new NotificationRepository(database).markRead(id);
        setNotifications((current) =>
          current.map((notification) =>
            notification.id === id ? { ...notification, is_read: true } : notification,
          ),
        );
        setError(null);
      } catch (markError: unknown) {
        setError(errorMessage(markError, 'No se pudo marcar el aviso como leído.'));
      }
    },
    [database],
  );

  const markAllRead = useCallback(async () => {
    try {
      await new NotificationRepository(database).markAllRead();
      setNotifications((current) =>
        current.map((notification) => ({ ...notification, is_read: true })),
      );
      setError(null);
    } catch (markError: unknown) {
      setError(errorMessage(markError, 'No se pudieron marcar los avisos como leídos.'));
    }
  }, [database]);

  const publishAlert = useCallback(
    async (crossing: CapacityThresholdCrossing, zone: CapacityAlertZone) => {
      const isClosing = crossing === 'CAPACITY_CLOSE';
      await storeNotification({
        id: createUuidV4(),
        type: 'CAPACITY_ALERT',
        title: isClosing ? 'Aforo casi completo' : 'Espacio disponible',
        content: isClosing
          ? `La zona ${zone.name} ha alcanzado el 95 % de ocupación.`
          : `La ocupación de ${zone.name} ha bajado del 95 %; vuelve a haber espacio disponible.`,
        related_zone_id: zone.id,
        received_at: new Date().toISOString(),
        is_read: false,
      });
    },
    [storeNotification],
  );

  const simulateNotification = useCallback(
    async (type: EventNotificationType, relatedZoneId?: string | null) => {
      if (!__DEV__ || !isOnline) {
        return false;
      }

      const notification = createDemoEventNotification(
        type,
        {
          id: createUuidV4(),
          received_at: new Date().toISOString(),
          related_zone_id: relatedZoneId,
        },
        isOnline,
      );
      if (!notification) {
        return false;
      }

      try {
        await storeNotification(notification);
        if (permissionState === 'granted' && Platform.OS !== 'web') {
          await Notifications.scheduleNotificationAsync({
            content: {
              title: notification.title,
              body: notification.content,
              data: { ...notification },
            },
            trigger: null,
          });
        }
        return true;
      } catch (simulationError: unknown) {
        setError(errorMessage(simulationError, 'No se pudo simular el aviso.'));
        return false;
      }
    },
    [isOnline, permissionState, storeNotification],
  );

  const unreadCount = useMemo(
    () => notifications.reduce((count, notification) => count + (notification.is_read ? 0 : 1), 0),
    [notifications],
  );
  const contextValue = useMemo<NotificationContextValue>(
    () => ({
      notifications,
      unreadCount,
      banner,
      permissionState,
      isOnline,
      canSimulate: __DEV__ && isOnline,
      error,
      requestPermission,
      openSettings,
      dismissBanner: () => setBanner(null),
      markRead,
      markAllRead,
      publishAlert,
      simulateNotification,
    }),
    [
      notifications,
      unreadCount,
      banner,
      permissionState,
      isOnline,
      error,
      requestPermission,
      openSettings,
      markRead,
      markAllRead,
      publishAlert,
      simulateNotification,
    ],
  );

  // El aviso va debajo de la cabecera de las pestañas para no tapar «Cerrar sesión».
  const bannerTop = (safeArea?.top ?? 0) + ALTO_CABECERA + 8;

  return (
    <NotificationContext.Provider value={contextValue}>
      {children}
      {banner ? (
        <View pointerEvents="box-none" style={[styles.bannerContainer, { top: bannerTop }]}>
          <View accessibilityLiveRegion="polite" style={styles.banner}>
            <View style={styles.bannerCopy}>
              <Text style={styles.bannerTitle}>{banner.title}</Text>
              <Text numberOfLines={2} style={styles.bannerMessage}>{banner.content}</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cerrar aviso"
              onPress={() => setBanner(null)}
              style={styles.closeButton}
            >
              <Text style={styles.closeText}>×</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </NotificationContext.Provider>
  );
}

export function useEventNotifications(): NotificationContextValue {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useEventNotifications debe usarse dentro de NotificationProvider.');
  }

  return context;
}

/** Alto de la cabecera de React Navigation sin el área segura (iOS, Android, web). */
const ALTO_CABECERA = Platform.select({ ios: 44, android: 56, default: 64 });

function createUuidV4(): string {
  const cryptoApi = (globalThis as {
    crypto?: { randomUUID?: () => string };
  }).crypto;
  if (cryptoApi?.randomUUID) {
    return cryptoApi.randomUUID();
  }

  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const randomValue = Math.floor(Math.random() * 16);
    const value = character === 'x' ? randomValue : (randomValue & 0x3) | 0x8;
    return value.toString(16);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function registerExpoPushToken(userId: string | null): Promise<void> {
  if (!userId || Platform.OS === 'web') return;
  if (!(await ensureSession())) return;

  const tokenResponse = await Notifications.getExpoPushTokenAsync();
  const expoPushToken = tokenResponse.data;
  if (!expoPushToken) return;

  const { error } = await supabase
    .from('device_push_tokens')
    .upsert(
      {
        user_id: userId,
        expo_push_token: expoPushToken,
        platform: Platform.OS,
      },
      { onConflict: 'user_id,expo_push_token' },
    );
  if (error) throw new Error(error.message);
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? `${fallback} ${error.message}` : fallback;
}

const styles = StyleSheet.create({
  bannerContainer: {
    position: 'absolute',
    left: 16,
    right: 16,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    backgroundColor: colores.primario,
    paddingHorizontal: 16,
    paddingVertical: 13,
    elevation: 8,
    shadowColor: colores.sombra,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
  },
  bannerCopy: { flex: 1 },
  bannerTitle: { color: colores.sobreNeon, fontSize: 14, fontWeight: '700' },
  bannerMessage: { color: colores.texto, fontSize: 12, marginTop: 3 },
  closeButton: { paddingHorizontal: 8, paddingVertical: 3 },
  closeText: { color: colores.sobreNeon, fontSize: 24, lineHeight: 26 },
});
