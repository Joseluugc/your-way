import React from 'react';
import { Text } from 'react-native';
import { render, screen, waitFor } from '@testing-library/react-native';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { NotificationRepository } from '../../src/database/NotificationRepository';
import { MapRepository } from '../../src/database/MapRepository';
import { MAP_SEED_EVENT_IDS } from '../../src/domain/map/mapMockData';
import { getMapSnapshot } from '../../src/domain/map/getMapSnapshot';
import type { MapSnapshot } from '../../src/domain/map/mapTypes';
import { NotificationProvider, useEventNotifications } from '../../src/providers/NotificationProvider';
import { useCapacityThresholdAlerts } from '../../src/hooks/useCapacityThresholdAlerts';
import { createAppDatabase } from '../helpers/appDatabase';

let mockDatabase: unknown = null;

jest.mock('expo-sqlite', () => ({
  useSQLiteContext: () => mockDatabase,
}));
jest.mock('expo-network', () => ({
  useNetworkState: () => ({ isConnected: false, isInternetReachable: false }),
}));
jest.mock('expo-linking', () => ({ openSettings: jest.fn() }));
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: 'denied' })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(async () => null),
}));
jest.mock('../../src/providers/AuthProvider', () => ({
  useAuth: () => ({ perfil: null, estado: 'sin-sesion' }),
}));
jest.mock('../../src/lib/supabase', () => ({
  supabase: {},
  ensureSession: jest.fn(async () => false),
}));

interface HarnessProps {
  snapshot: MapSnapshot;
  initialSyncComplete: boolean;
}

function CapacityAlertHarness({ snapshot, initialSyncComplete }: HarnessProps) {
  const { publishAlert } = useEventNotifications();
  useCapacityThresholdAlerts({
    snapshot,
    initialSyncComplete,
    publishAlert,
    onError: (error) => {
      throw error;
    },
  });
  return null;
}

function NotificationHistory() {
  const { notifications } = useEventNotifications();
  return <Text testID="notification-history">{notifications.map(({ title }) => title).join(', ')}</Text>;
}

describe('alertas automáticas de aforo', () => {
  let temp: Awaited<ReturnType<typeof createAppDatabase>>;

  beforeEach(async () => {
    temp = await createAppDatabase();
    mockDatabase = temp.database;
  });

  afterEach(() => {
    temp.cleanup();
  });

  it('publica solo al cruzar el 95% y conserva el historial consultable offline', async () => {
    const repository = new MapRepository(temp.database);
    const notifications = new NotificationRepository(temp.database);
    const eventId = MAP_SEED_EVENT_IDS[0];
    const zoneId = '550e8400-e29b-41d4-a716-446655440013';
    const zone = (await getMapSnapshot(repository, eventId)).zones.find(
      (item) => item.zone.id === zoneId,
    );
    expect(zone?.current_capacity).toBe(94);

    const view = await render(
      <NotificationProvider>
        <CapacityAlertHarness
          snapshot={await getMapSnapshot(repository, eventId)}
          initialSyncComplete
        />
      </NotificationProvider>,
    );

    await waitFor(async () => {
      expect(await notifications.getLatest()).toHaveLength(0);
    });

    const addLog = async (id: string, action: 'ENTRY' | 'EXIT', second: number) => {
      await repository.saveAccessLog({
        id,
        user_id: null,
        zone_id: zoneId,
        action,
        timestamp: `2026-11-16T10:00:${String(second).padStart(2, '0')}.000Z`,
      });
    };
    const updateSnapshot = async () => {
      const snapshot = await getMapSnapshot(repository, eventId);
      await view.rerender(
        <NotificationProvider>
          <CapacityAlertHarness snapshot={snapshot} initialSyncComplete />
        </NotificationProvider>,
      );
    };

    await addLog('650e8400-e29b-41d4-a716-446655440001', 'ENTRY', 1);
    await updateSnapshot();
    await waitFor(async () => expect(await notifications.getLatest()).toHaveLength(1));
    expect((await notifications.getLatest())[0]).toMatchObject({
      type: 'CAPACITY_ALERT',
      title: 'Aforo casi completo',
      related_zone_id: zoneId,
      is_read: false,
    });

    await addLog('650e8400-e29b-41d4-a716-446655440002', 'ENTRY', 2);
    await updateSnapshot();
    await addLog('650e8400-e29b-41d4-a716-446655440003', 'EXIT', 3);
    await updateSnapshot();
    await waitFor(async () => expect(await notifications.getLatest()).toHaveLength(1));

    await addLog('650e8400-e29b-41d4-a716-446655440004', 'EXIT', 4);
    await updateSnapshot();
    await waitFor(async () => expect(await notifications.getLatest()).toHaveLength(2));
    const saved = await notifications.getLatest();
    expect(saved[0]).toMatchObject({
      type: 'CAPACITY_ALERT',
      title: 'Espacio disponible',
      related_zone_id: zoneId,
    });
    expect(saved[0].content).toContain('bajado del 95 %');

    await view.unmount();
    const reopenedView = await render(
      <NotificationProvider>
        <NotificationHistory />
      </NotificationProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('notification-history')).toHaveTextContent(
        /Espacio disponible.*Aforo casi completo|Aforo casi completo.*Espacio disponible/,
      );
    });
    const reopenedHistory = await new NotificationRepository(temp.database).getLatest();
    expect(reopenedHistory).toHaveLength(2);
    await reopenedView.unmount();
  });
});
