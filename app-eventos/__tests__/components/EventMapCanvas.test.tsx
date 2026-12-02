import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { describe, expect, it, jest } from '@jest/globals';
import EventMapCanvas from '../../src/components/EventMapCanvas';
import type { Stand, ZoneOccupancy } from '../../src/domain/map/mapTypes';

const STAND: Stand = {
  id: '550e8400-e29b-41d4-a716-446655440001',
  name: 'Estand de prueba',
  owner_id: null,
  map_x: 20,
  map_y: 30,
  evento_id: '00000000-0000-4000-8000-000000000001',
  zone_id: null,
  sync_status: 'SYNCED',
};

const ZONE: ZoneOccupancy = {
  zone: {
    id: '550e8400-e29b-41d4-a716-446655440011',
    name: 'Sala de prueba',
    max_capacity: 100,
    current_capacity: 0,
    required_role: 'ATTENDEE',
    evento_id: '00000000-0000-4000-8000-000000000001',
  },
  current_capacity: 0,
  occupancy_percentage: 0,
  level: 'available',
};

describe('EventMapCanvas ficha de detalle', () => {
  it('abre y permite editar la ficha de un estand', async () => {
    const onEditStand = jest.fn();
    const view = await render(
      <EventMapCanvas
        stands={[STAND]}
        zones={[]}
        occupancyDataSource="cache"
        lastUpdatedAt={null}
        managementMode
        onEditStand={onEditStand}
      />,
    );

    fireEvent.press(view.getByLabelText('Estand: Estand de prueba. Pulsa para ver su ficha.'));

    const editButton = await waitFor(() =>
      view.getByLabelText('Editar ubicación y datos del estand Estand de prueba'),
    );
    fireEvent.press(editButton);

    expect(onEditStand).toHaveBeenCalledWith(STAND);
  });

  it('abre y permite editar la ficha de una sala', async () => {
    const onEditZone = jest.fn();
    const view = await render(
      <EventMapCanvas
        stands={[]}
        zones={[ZONE]}
        occupancyDataSource="cache"
        lastUpdatedAt={null}
        managementMode
        onEditZone={onEditZone}
      />,
    );

    const zoneMarker = view.getAllByLabelText(
        'Sala Sala de prueba. 0 / 100 asistentes · Disponible (0%). Aforo en caché · sin sincronización confirmada. Pulsa para ver la ficha.',
      )[0];
    fireEvent.press(zoneMarker);

    const editButton = await waitFor(() =>
      view.getByLabelText('Editar ubicación y datos de la sala Sala de prueba'),
    );
    fireEvent.press(editButton);

    expect(onEditZone).toHaveBeenCalledWith(ZONE.zone);
  });
});
