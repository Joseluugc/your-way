import { useEffect, useRef } from 'react';
import type { MapSnapshot } from '../domain/map/mapTypes';
import {
  evaluateCapacityThresholdCrossing,
  type CapacityAlertZone,
  type CapacityMeasurement,
  type CapacityThresholdCrossing,
} from '../domain/map/evaluateCapacityThresholdCrossing';

type PublishCapacityAlert = (
  crossing: CapacityThresholdCrossing,
  zone: CapacityAlertZone,
) => Promise<void>;

interface CapacityThresholdAlertsOptions {
  snapshot: MapSnapshot | null;
  initialSyncComplete: boolean;
  publishAlert: PublishCapacityAlert;
  onError: (error: unknown) => void;
}

export function useCapacityThresholdAlerts({
  snapshot,
  initialSyncComplete,
  publishAlert,
  onError,
}: CapacityThresholdAlertsOptions): void {
  const previousCapacities = useRef<Map<string, CapacityMeasurement> | null>(null);

  useEffect(() => {
    if (!snapshot) return;

    const currentCapacities = new Map<string, CapacityMeasurement>(
      snapshot.zones.map(({ zone, current_capacity, occupancy_percentage }) => [
        zone.id,
        {
          currentCapacity: current_capacity,
          maxCapacity: occupancy_percentage === null ? null : zone.max_capacity,
        },
      ]),
    );
    const previous = previousCapacities.current;

    if (!previous) {
      if (initialSyncComplete) {
        previousCapacities.current = currentCapacities;
      }
      return;
    }

    for (const { zone, current_capacity } of snapshot.zones) {
      const previousCapacity = previous.get(zone.id);
      if (!previousCapacity) continue;

      const crossing = evaluateCapacityThresholdCrossing(previousCapacity, {
        currentCapacity: current_capacity,
        maxCapacity: zone.max_capacity,
      });
      if (crossing) {
        void publishAlert(crossing, { id: zone.id, name: zone.name }).catch(onError);
      }
    }

    previousCapacities.current = currentCapacities;
  }, [snapshot, initialSyncComplete, publishAlert, onError]);
}
