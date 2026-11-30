export type CapacityThresholdCrossing = 'CAPACITY_CLOSE' | 'CAPACITY_OPEN';

export interface CapacityMeasurement {
  currentCapacity: number;
  maxCapacity: number | null;
}

export interface CapacityAlertZone {
  id: string;
  name: string;
}

export function evaluateCapacityThresholdCrossing(
  previous: CapacityMeasurement,
  current: CapacityMeasurement,
): CapacityThresholdCrossing | null {
  const previousPercentage = occupancyPercentage(previous);
  const currentPercentage = occupancyPercentage(current);
  if (previousPercentage === null || currentPercentage === null) {
    return null;
  }

  if (previousPercentage < 95 && currentPercentage >= 95) {
    return 'CAPACITY_CLOSE';
  }
  if (previousPercentage >= 95 && currentPercentage < 95) {
    return 'CAPACITY_OPEN';
  }
  return null;
}

function occupancyPercentage(measurement: CapacityMeasurement): number | null {
  if (
    !Number.isFinite(measurement.currentCapacity) ||
    measurement.currentCapacity < 0 ||
    measurement.maxCapacity === null ||
    !Number.isFinite(measurement.maxCapacity) ||
    measurement.maxCapacity <= 0
  ) {
    return null;
  }
  const percentage = (measurement.currentCapacity / measurement.maxCapacity) * 100;
  return Number.isFinite(percentage) ? percentage : null;
}
