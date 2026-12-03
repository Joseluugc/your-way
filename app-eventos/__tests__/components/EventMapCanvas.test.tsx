import React from 'react';
import { Image, Platform } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { afterEach as afterEachJest, describe, expect, it, jest } from '@jest/globals';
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

const originalGetSize = Image.getSize;

afterEachJest(() => {
  jest.restoreAllMocks();
  Object.defineProperty(Image, 'getSize', { configurable: true, writable: true, value: originalGetSize });
});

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

  it('proyecta stands y zonas sobre el plano y conserva una transformación SVG común al hacer zoom', async () => {
    Object.defineProperty(Image, 'getSize', {
      configurable: true,
      value: (_uri: string, success: (width: number, height: number) => void) => {
        success(1600, 900);
      },
    });
    const zone = {
      ...ZONE,
      zone: {
        ...ZONE.zone,
        map_x: 100,
        map_y: 0,
        area: [{ x: 90, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 10 }],
      },
    };
    const view = await render(
      <EventMapCanvas
        mapImageUri="file:///documents/plano.jpg"
        stands={[{ ...STAND, map_x: 20, map_y: 30 }]}
        zones={[zone]}
        occupancyDataSource="cache"
        lastUpdatedAt={null}
      />,
    );

    await waitFor(() => expect(view.getByTestId('event-map-image')).toBeTruthy());
    expect(view.getByTestId('event-map-image').props).toMatchObject({
      x: 0,
      y: 118.75,
      width: 1000,
      height: 562.5,
      accessibilityLabel: 'Plano del recinto',
      pointerEvents: 'none',
    });
    expect(view.getByTestId('event-map-image').props.accessible)
      .toBe(Platform.OS === 'web' ? undefined : true);
    expect(
      view.getByLabelText('Estand: Estand de prueba. Pulsa para ver su ficha.'),
    ).toBeTruthy();
    expect(view.getByTestId('map-stand-pin-550e8400-e29b-41d4-a716-446655440001').props)
      .toMatchObject({ cx: 200, cy: 287.5 });
    expect(view.getByTestId('map-zone-pin-550e8400-e29b-41d4-a716-446655440011').props)
      .toMatchObject({ cx: 1000, cy: 118.75 });

    expect(view.getByLabelText('Zoom 100 por ciento')).toBeTruthy();
    expect(view.getByTestId('map-stand-550e8400-e29b-41d4-a716-446655440001').parent)
      .toBe(view.getByTestId('event-map-image').parent);
    await fireEvent.press(view.getByLabelText('Aumentar zoom del mapa'));
    expect(await view.findByLabelText('Zoom 125 por ciento')).toBeTruthy();
    expect(view.getByTestId('event-map-image').parent).toBe(
      view.getByTestId('map-stand-550e8400-e29b-41d4-a716-446655440001').parent,
    );
    expect(view.getByTestId('map-zone-550e8400-e29b-41d4-a716-446655440011').parent)
      .toBe(view.getByTestId('event-map-image').parent);
    expect(view.getByTestId('map-zone-area-550e8400-e29b-41d4-a716-446655440011').parent)
      .toBe(view.getByTestId('event-map-image').parent);
    await fireEvent.press(
      view.getByLabelText('Estand: Estand de prueba. Pulsa para ver su ficha.'),
    );
    expect(await view.findByText('Posición en el plano: 20, 30')).toBeOnTheScreen();
  });

  it('renderiza polígonos y porcentaje accesible en el respaldo vectorial sin imagen', async () => {
    const zone = {
      ...ZONE,
      zone: {
        ...ZONE.zone,
        map_x: 50,
        map_y: 50,
        area: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 0, y: 100 },
        ],
      },
    };
    const view = await render(
      <EventMapCanvas
        stands={[]}
        zones={[zone]}
        occupancyDataSource="cache"
        lastUpdatedAt={null}
      />,
    );

    expect(view.getByTestId('event-map-vector-fallback')).toBeTruthy();
    expect(view.getByTestId('map-zone-area-550e8400-e29b-41d4-a716-446655440011').props)
      .toMatchObject({ d: 'M100 100 900 100 900 530 100 530z' });
    expect(
      view.getAllByLabelText(
        'Sala Sala de prueba. 0 / 100 asistentes · Disponible (0%). Aforo en caché · sin sincronización confirmada. Pulsa para ver la ficha.',
      ).length,
    ).toBeGreaterThan(0);
  });

  it('si no se puede cargar la imagen conserva el plano vectorial y muestra el aviso', async () => {
    Object.defineProperty(Image, 'getSize', {
      configurable: true,
      value: (
        _uri: string,
        _success: (width: number, height: number) => void,
        failure: (error?: unknown) => void,
      ) => failure(new Error('archivo no disponible')),
    });
    const view = await render(
      <EventMapCanvas
        mapImageUri="file:///documents/ausente.jpg"
        stands={[STAND]}
        zones={[]}
        occupancyDataSource="cache"
        lastUpdatedAt={null}
      />,
    );

    expect(await view.findByText('No se pudo cargar el plano; se muestra el mapa vectorial.'))
      .toBeOnTheScreen();
    expect(view.getByTestId('event-map-vector-fallback')).toBeTruthy();
    expect(view.queryByTestId('event-map-image')).toBeNull();
  });
});
