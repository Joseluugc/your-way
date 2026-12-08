import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type PanResponderGestureState,
} from 'react-native';
import Svg, { Circle, G, Image as SvgImage, Path, Polygon, Rect, Text as SvgText } from 'react-native-svg';
import {
  canvasPointToViewportPoint,
  canvasPointToMapCoordinates,
  mapCoordinatesToCanvasPoint,
  mapCoordinatesToViewportPoint,
  MAP_VIEW_WIDTH,
  viewportPointToCanvasPoint,
} from '../domain/map/mapCoordinates';
import {
  calculateContainFrame,
  framePointToMapCoordinates,
  mapCoordinatesToFramePoint,
  type ContentFrame,
} from '../domain/map/mapImageProjection';
import { getOccupancyStatus } from '../domain/map/occupancyStatus';
import OccupancyIndicator from './OccupancyIndicator';
import { logrosDeOrigen, type EventAchievement } from '../domain/gamification/logrosEvento';
import type {
  MapCoordinates,
  MapAreaPoint,
  Stand,
  Zone,
  ZoneOccupancy,
} from '../domain/map/mapTypes';

import { colores, fuentes } from '../theme';
const BASE_VIEW_HEIGHT = 800;
const ZONES_TOP = 650;
const ZONE_ROW_HEIGHT = 110;
const MIN_ZOOM = 0.75;
const MAX_ZOOM = 3;
const MAX_STAND_NAME_LENGTH = 22;
const MAX_ZONE_NAME_LENGTH = 25;
const VECTOR_MAP_FRAME: ContentFrame = {
  offsetX: 100,
  offsetY: 100,
  width: 800,
  height: 430,
};

export type OccupancyDataSource = 'realtime' | 'cache' | 'demo';

interface EventMapCanvasProps {
  stands: readonly Stand[];
  zones: readonly ZoneOccupancy[];
  mapImageUri?: string | null;
  occupancyDataSource: OccupancyDataSource;
  lastUpdatedAt: string | null;
  loading?: boolean;
  demoData?: boolean;
  onPanningChange?: (panning: boolean) => void;
  managementMode?: boolean;
  placingStandLocation?: boolean;
  placingZoneArea?: boolean;
  previewZoneArea?: readonly MapAreaPoint[];
  previewCoordinates?: MapCoordinates | null;
  onMapCoordinateSelect?: (coordinates: MapCoordinates) => void;
  onEditStand?: (stand: Stand) => void;
  onEditZone?: (zone: Zone) => void;
  canDeleteStand?: (stand: Stand) => boolean;
  canDeleteZone?: (zone: Zone) => boolean;
  onDeleteStand?: (stand: Stand) => void;
  onDeleteZone?: (zone: Zone) => void;
  /** Spec 12: logros configurables del evento; la ficha lista los del stand o la sala. */
  logros?: readonly EventAchievement[];
}

/**
 * Posición del toque relativa al elemento pulsado. En web, `onPress` recibe el `MouseEvent`
 * del DOM, que no tiene `locationX/Y` (darían `NaN`), sino `offsetX/Y`.
 */
function getPressLocation(event: GestureResponderEvent): Point {
  const nativeEvent = event.nativeEvent as GestureResponderEvent['nativeEvent'] & {
    offsetX?: number;
    offsetY?: number;
  };
  if (Number.isFinite(nativeEvent.locationX) && Number.isFinite(nativeEvent.locationY)) {
    return { x: nativeEvent.locationX, y: nativeEvent.locationY };
  }
  return { x: nativeEvent.offsetX ?? 0, y: nativeEvent.offsetY ?? 0 };
}

/** Dibujo de prueba del recinto (escenario, entrada y pasillo) bajo los estands. */
function VenueSketch() {
  return (
    <G pointerEvents="none" testID="event-map-vector-fallback">
      <Rect
        fill={colores.superficie}
        height="70"
        rx="12"
        stroke={colores.borde}
        strokeWidth="2"
        width="320"
        x="340"
        y="60"
      />
      <SvgText fill={colores.primario} fontSize="20" fontWeight="700" textAnchor="middle" x="500" y="102">
        ESCENARIO
      </SvgText>
      <Path
        d="M500 130 L500 560"
        stroke={colores.borde}
        strokeDasharray="12 10"
        strokeLinecap="round"
        strokeWidth="18"
      />
      <Rect fill={colores.superficieAlta} height="44" rx="10" stroke={colores.aviso} strokeWidth="2" width="180" x="410" y="560" />
      <SvgText fill={colores.aviso} fontSize="17" fontWeight="700" textAnchor="middle" x="500" y="589">
        ENTRADA
      </SvgText>
    </G>
  );
}

type SelectedMapItem =
  | { kind: 'stand'; value: Stand }
  | { kind: 'zone'; value: ZoneOccupancy };

interface Point {
  x: number;
  y: number;
}

function getImageSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    Image.getSize(
      uri,
      (width, height) => resolve({ width, height }),
      (error: unknown) =>
        reject(error instanceof Error ? error : new Error('No se pudieron leer las dimensiones del plano.')),
    );
  });
}

export default function EventMapCanvas({
  stands,
  zones,
  mapImageUri = null,
  occupancyDataSource,
  lastUpdatedAt,
  loading = false,
  demoData = false,
  onPanningChange,
  managementMode = false,
  placingStandLocation = false,
  placingZoneArea = false,
  previewZoneArea = [],
  previewCoordinates = null,
  onMapCoordinateSelect,
  onEditStand,
  onEditZone,
  canDeleteStand,
  canDeleteZone,
  onDeleteStand,
  onDeleteZone,
  logros = [],
}: EventMapCanvasProps) {
  const [selectedItem, setSelectedItem] = useState<SelectedMapItem | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [viewport, setViewport] = useState({ width: 1, height: 1 });
  const [imageDimensions, setImageDimensions] = useState<{
    uri: string;
    width: number;
    height: number;
  } | null>(null);
  const [imageErrorUri, setImageErrorUri] = useState<string | null>(null);
  const panStart = useRef<Point>({ x: 0, y: 0 });
  const panRef = useRef<Point>({ x: 0, y: 0 });
  const zoomRef = useRef(1);

  const zoneColumns = Math.min(3, Math.max(1, zones.length));
  const viewHeight = Math.max(
    BASE_VIEW_HEIGHT,
    ZONES_TOP + Math.ceil(zones.length / zoneColumns) * ZONE_ROW_HEIGHT + 20,
  );
  const pixelsPerUnit = Math.min(viewport.width / MAP_VIEW_WIDTH, viewport.height / viewHeight);

  useEffect(() => {
    if (!mapImageUri) return;
    let active = true;
    void getImageSize(mapImageUri)
      .then(({ width, height }) => {
        if (active && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
          setImageDimensions({ uri: mapImageUri, width, height });
        } else if (active) {
          setImageErrorUri(mapImageUri);
        }
      })
      .catch(() => {
        if (active) setImageErrorUri(mapImageUri);
      });
    return () => {
      active = false;
    };
  }, [mapImageUri]);

  const imageFrame = useMemo(
    () =>
      mapImageUri && imageDimensions?.uri === mapImageUri && imageErrorUri !== mapImageUri
        ? calculateContainFrame(
            MAP_VIEW_WIDTH,
            BASE_VIEW_HEIGHT,
            imageDimensions.width,
            imageDimensions.height,
          )
        : null,
    [imageDimensions, imageErrorUri, mapImageUri],
  );
  const imageReady = imageFrame !== null;
  const positionedStands = useMemo(
    () => getPositionedStands(stands, imageFrame),
    [imageFrame, stands],
  );
  const previewPoint = previewCoordinates
    ? imageFrame
      ? mapCoordinatesToFramePoint(previewCoordinates, imageFrame)
      : mapCoordinatesToCanvasPoint(previewCoordinates)
    : null;
  const projectionFrame = imageFrame ?? VECTOR_MAP_FRAME;
  const zoneMarkers = useMemo(() => {
    const columnWidth = 860 / zoneColumns;

    return zones.map((zone, index) => ({
      zone,
      x: 70 + (index % zoneColumns) * columnWidth,
      y: ZONES_TOP + Math.floor(index / zoneColumns) * ZONE_ROW_HEIGHT,
      width: Math.min(260, columnWidth - 18),
    }));
  }, [zoneColumns, zones]);
  const positionedZones = useMemo(
    () =>
      zones.flatMap((zone) => {
        const mapX = zone.zone.map_x;
        const mapY = zone.zone.map_y;
        if (typeof mapX !== 'number' || typeof mapY !== 'number') return [];
        const point = mapCoordinatesToFramePoint({ map_x: mapX, map_y: mapY }, projectionFrame);
        return point ? [{ zone, ...point }] : [];
      }),
    [projectionFrame, zones],
  );
  const positionedZoneAreas = useMemo(
    () =>
      zones.flatMap((zone) => {
        const area = zone.zone.area;
        if (!area || area.length < 3) return [];
        const points = areaToSvgPoints(area, projectionFrame);
        return points ? [{ zone, points }] : [];
      }),
    [projectionFrame, zones],
  );
  const previewAreaPoints = useMemo(
    () => areaToSvgPoints(previewZoneArea, projectionFrame),
    [previewZoneArea, projectionFrame],
  );
  const unpositionedZoneMarkers = useMemo(
    () =>
      zoneMarkers.filter(({ zone }) => {
            const mapX = zone.zone.map_x;
            const mapY = zone.zone.map_y;
            return (
              typeof mapX !== 'number' ||
              typeof mapY !== 'number' ||
              mapCoordinatesToFramePoint({ map_x: mapX, map_y: mapY }, projectionFrame) === null
            );
          }),
    [projectionFrame, zoneMarkers],
  );

  const handlePanGrant = useCallback(() => {
    panStart.current = panRef.current;
    onPanningChange?.(true);
  }, [onPanningChange]);

  const handlePanMove = useCallback(
    (_event: GestureResponderEvent, gesture: PanResponderGestureState) => {
      const nextPan = clampPan(
        {
          x: panStart.current.x + gesture.dx / Math.max(pixelsPerUnit, 0.01),
          y: panStart.current.y + gesture.dy / Math.max(pixelsPerUnit, 0.01),
        },
        zoomRef.current,
        viewHeight,
      );
      panRef.current = nextPan;
      setPan(nextPan);
    },
    [pixelsPerUnit, viewHeight],
  );

  const handlePanEnd = useCallback(() => onPanningChange?.(false), [onPanningChange]);

  const panResponder = useMemo(
    () => {
      // PanResponder reads these callbacks only in response to touch gestures.
      // eslint-disable-next-line react-hooks/refs
      return PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (
          _event: GestureResponderEvent,
          gesture: PanResponderGestureState,
        ) => Math.abs(gesture.dx) > 5 || Math.abs(gesture.dy) > 5,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: handlePanGrant,
        onPanResponderMove: handlePanMove,
        onPanResponderRelease: handlePanEnd,
        onPanResponderTerminate: handlePanEnd,
      });
    },
    [handlePanEnd, handlePanGrant, handlePanMove],
  );

  const handleZoom = (direction: 1 | -1) => {
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom + direction * 0.25));
    zoomRef.current = nextZoom;
    setZoom(nextZoom);
    const nextPan = clampPan(panRef.current, nextZoom, viewHeight);
    panRef.current = nextPan;
    setPan(nextPan);
  };

  const empty = stands.length === 0 && zones.length === 0 && !managementMode && !mapImageUri;

  return (
    <View style={styles.container}>
      <View style={styles.heading}>
        <View style={styles.headingCopy}>
          <Text style={styles.title}>Plano 2D</Text>
          <Text style={styles.subtitle}>Toca un estand o una sala para ver su nombre.</Text>
        </View>
        <View style={styles.zoomControls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reducir zoom del mapa"
            disabled={empty}
            onPress={() => handleZoom(-1)}
            style={[styles.zoomButton, empty && styles.disabledButton]}
          >
            <Text style={styles.zoomButtonText}>−</Text>
          </Pressable>
          <Text accessibilityLabel={`Zoom ${Math.round(zoom * 100)} por ciento`} style={styles.zoomValue}>
            {Math.round(zoom * 100)}%
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Aumentar zoom del mapa"
            disabled={empty}
            onPress={() => handleZoom(1)}
            style={[styles.zoomButton, empty && styles.disabledButton]}
          >
            <Text style={styles.zoomButtonText}>+</Text>
          </Pressable>
        </View>
      </View>

      {demoData ? (
        <Text style={styles.demoNotice}>Datos de ejemplo para probar el mapa.</Text>
      ) : null}
      <Text style={styles.freshnessLabel}>
        {getOccupancyFreshnessLabel(occupancyDataSource, lastUpdatedAt)}
      </Text>

      {empty ? (
        <View accessibilityLiveRegion="polite" style={styles.emptyState}>
          {loading ? <ActivityIndicator color={colores.primario} /> : null}
          <Text style={styles.emptyTitle}>
            {loading ? 'Cargando el plano…' : 'Todavía no hay elementos en el mapa'}
          </Text>
          <Text style={styles.emptyDescription}>
            {loading
              ? 'El plano aparecerá aquí cuando estén disponibles sus datos.'
              : 'Los estands y las salas aparecerán aquí cuando se añadan al evento.'}
          </Text>
        </View>
      ) : (
        <>
          <View
            onLayout={(event) =>
              setViewport({
                width: Math.max(event.nativeEvent.layout.width, 1),
                height: Math.max(event.nativeEvent.layout.height, 1),
              })
            }
            {...panResponder.panHandlers}
            accessibilityRole="image"
            accessibilityLabel="Plano 2D interactivo con estands y salas"
            accessibilityHint="Arrastra para desplazarte. Usa los botones de zoom y la lista de salas para recorrerlo con el lector de pantalla"
            style={styles.mapFrame}
          >
            <Svg
              height="100%"
              pointerEvents="none"
              viewBox={`0 0 ${MAP_VIEW_WIDTH} ${viewHeight}`}
              width="100%"
            >
              <Rect fill={colores.fondo} height={viewHeight} rx="24" width={MAP_VIEW_WIDTH} />
              <G
                transform={`translate(${pan.x} ${pan.y}) translate(${MAP_VIEW_WIDTH / 2} ${viewHeight / 2}) scale(${zoom}) translate(${-MAP_VIEW_WIDTH / 2} ${-viewHeight / 2})`}
              >
                {imageReady && imageFrame && mapImageUri ? (
                  <SvgImage
                    accessible={Platform.OS === 'web' ? undefined : true}
                    accessibilityLabel="Plano del recinto"
                    href={mapImageUri}
                    height={imageFrame.height}
                    preserveAspectRatio="none"
                    pointerEvents="none"
                    testID="event-map-image"
                    width={imageFrame.width}
                    x={imageFrame.offsetX}
                    y={imageFrame.offsetY}
                  />
                ) : (
                  <>
                    <VenueSketch />
                    <SvgText fill={colores.textoSuave} fontSize="19" fontWeight="700" x="48" y="46">
                      ESTANDS
                    </SvgText>
                  </>
                )}
                {positionedZoneAreas.map(({ zone, points }) => (
                  <Polygon
                    key={`zone-area-${zone.zone.id}`}
                    fill={getOccupancyStatus(zone.level).color}
                    fillOpacity={0.28}
                    points={points}
                    pointerEvents="none"
                    stroke={getOccupancyStatus(zone.level).color}
                    strokeWidth="5"
                    testID={`map-zone-area-${zone.zone.id}`}
                  />
                ))}
                {placingZoneArea && previewZoneArea.length >= 2 && previewAreaPoints ? (
                  <Polygon
                    fill={previewZoneArea.length >= 3 ? colores.aviso : 'none'}
                    fillOpacity={0.2}
                    points={previewAreaPoints}
                    pointerEvents="none"
                    stroke={colores.aviso}
                    strokeDasharray="10 8"
                    strokeWidth="5"
                    testID="map-zone-area-preview"
                  />
                ) : null}
                {placingZoneArea
                  ? previewZoneArea.map((point, index) => {
                      const projected = mapCoordinatesToFramePoint(
                        { map_x: point.x, map_y: point.y },
                        projectionFrame,
                      );
                      return projected ? (
                        <Circle
                          key={`zone-point-preview-${index}`}
                          cx={projected.x}
                          cy={projected.y}
                          fill={colores.aviso}
                          r="8"
                          pointerEvents="none"
                        />
                      ) : null;
                    })
                  : null}
                {positionedStands.map(({ stand, x, y }) => (
                  <G key={stand.id} testID={`map-stand-${stand.id}`}>
                    <Circle
                      cx={x}
                      cy={y}
                      fill={colores.primario}
                      r="28"
                      stroke={colores.fondo}
                      strokeWidth="5"
                      testID={`map-stand-pin-${stand.id}`}
                    />
                    <SvgText
                      fill={colores.texto}
                      stroke={colores.fondo}
                      strokeWidth="1"
                      fontSize="18"
                      fontWeight="700"
                      pointerEvents="none"
                      textAnchor="middle"
                      x={x}
                      y={y + 50}
                    >
                      {truncate(stand.name, MAX_STAND_NAME_LENGTH)}
                    </SvgText>
                  </G>
                ))}
                {previewPoint ? (
                  <Circle
                    cx={previewPoint.x}
                    cy={previewPoint.y}
                    fill={colores.aviso}
                    r="22"
                    stroke={colores.fondo}
                    strokeWidth="5"
                  />
                ) : null}

                {unpositionedZoneMarkers.length > 0 ? (
                  <SvgText fill={colores.textoSuave} fontSize="19" fontWeight="700" x="48" y="635">
                    SALAS SIN ÁREA DEFINIDA
                  </SvgText>
                ) : null}
                {positionedZones.map(({ zone, x, y }) => (
                  <G key={zone.zone.id} testID={`map-zone-${zone.zone.id}`}>
                    <Circle
                      cx={x}
                      cy={y}
                      fill={getOccupancyStatus(zone.level).color}
                      r="34"
                      stroke={colores.fondo}
                      strokeWidth="2"
                      testID={`map-zone-pin-${zone.zone.id}`}
                    />
                    <SvgText
                      fill="#FFFFFF"
                      fontSize="30"
                      fontWeight="800"
                      pointerEvents="none"
                      textAnchor="middle"
                      x={x}
                      y={y + 11}
                    >
                      {getOccupancyStatus(zone.level).icon}
                    </SvgText>
                    <SvgText
                      fill={colores.texto}
                      stroke={colores.fondo}
                      strokeWidth="1"
                      fontSize="17"
                      fontWeight="700"
                      pointerEvents="none"
                      textAnchor="middle"
                      x={x}
                      y={y + 54}
                    >
                      {truncate(zone.zone.name, MAX_ZONE_NAME_LENGTH)}
                    </SvgText>
                    <SvgText
                      fill={colores.texto}
                      stroke={colores.fondo}
                      strokeWidth="1"
                      fontSize="14"
                      fontWeight="600"
                      pointerEvents="none"
                      textAnchor="middle"
                      x={x}
                      y={y + 74}
                    >
                      {zone.level === 'unavailable'
                        ? getOccupancyStatus('unavailable').label
                        : `${Math.round(zone.occupancy_percentage ?? 0)}% · ${getZoneStatusLabel(zone)}`}
                    </SvgText>
                  </G>
                ))}
                {unpositionedZoneMarkers.map(({ zone, x, y, width }) => (
                  <G key={zone.zone.id}>
                    <Circle
                      cx={x + width / 2}
                      cy={y + 34}
                      fill={getOccupancyStatus(zone.level).color}
                      stroke={colores.fondo}
                      strokeWidth="2"
                      r="34"
                    />
                    <SvgText
                      fill="#FFFFFF"
                      fontSize="30"
                      fontWeight="800"
                      pointerEvents="none"
                      textAnchor="middle"
                      x={x + width / 2}
                      y={y + 45}
                    >
                      {getOccupancyStatus(zone.level).icon}
                    </SvgText>
                    <SvgText
                      fill={colores.texto}
                      stroke={colores.fondo}
                      strokeWidth="1"
                      fontSize="17"
                      fontWeight="700"
                      pointerEvents="none"
                      textAnchor="middle"
                      x={x + width / 2}
                      y={y + 88}
                    >
                      {truncate(zone.zone.name, MAX_ZONE_NAME_LENGTH)}
                    </SvgText>
                    <SvgText
                      fill={colores.texto}
                      stroke={colores.fondo}
                      strokeWidth="1"
                      fontSize="14"
                      fontWeight="600"
                      pointerEvents="none"
                      textAnchor="middle"
                      x={x + width / 2}
                      y={y + 108}
                    >
                      {zone.level === 'unavailable'
                        ? getOccupancyStatus('unavailable').label
                        : `${Math.round(zone.occupancy_percentage ?? 0)}% · ${getZoneStatusLabel(zone)}`}
                    </SvgText>
                  </G>
                ))}
              </G>
            </Svg>
            <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
              {placingStandLocation || placingZoneArea ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    placingZoneArea
                      ? 'Añadir o mover un punto del área de la sala tocando el plano'
                      : 'Elegir ubicación tocando el plano'
                  }
                  onPress={(event) => {
                    const canvasPoint = viewportPointToCanvasPoint(
                      getPressLocation(event),
                      pan,
                      zoom,
                      viewport,
                      viewHeight,
                    );
                    const coordinates = imageFrame
                      ? framePointToMapCoordinates(canvasPoint, imageFrame)
                      : canvasPointToMapCoordinates(
                          getPressLocation(event),
                          pan,
                          zoom,
                          viewport,
                          viewHeight,
                        );
                    if (
                      coordinates &&
                      (!placingZoneArea ||
                        (coordinates.map_x >= 0 &&
                          coordinates.map_x <= 100 &&
                          coordinates.map_y >= 0 &&
                          coordinates.map_y <= 100))
                    ) {
                      onMapCoordinateSelect?.(coordinates);
                    }
                  }}
                  style={StyleSheet.absoluteFill}
                />
              ) : null}
              {positionedStands.map(({ stand, x, y }) => {
                const point = mapCoordinatesToViewportPoint(
                  { map_x: stand.map_x, map_y: stand.map_y },
                  pan,
                  zoom,
                  viewport,
                  viewHeight,
                  imageFrame ?? undefined,
                );
                return (
                  !placingStandLocation && !placingZoneArea ? <Pressable
                    key={stand.id}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={`Estand: ${stand.name}. Pulsa para ver su ficha.`}
                    onPress={() => setSelectedItem({ kind: 'stand', value: stand })}
                    style={[
                      styles.markerHitTarget,
                      { left: point.x - 28, top: point.y - 28 },
                    ]}
                  /> : null
                );
              })}
              {positionedZones.map(({ zone, x, y }) => {
                const point = canvasPointToViewportPoint(
                  { x, y },
                  pan,
                  zoom,
                  viewport,
                  viewHeight,
                );
                return (
                  !placingStandLocation && !placingZoneArea ? <Pressable
                    key={zone.zone.id}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={getZoneAccessibilityLabel(
                      zone,
                      occupancyDataSource,
                      lastUpdatedAt,
                    )}
                    onPress={() => setSelectedItem({ kind: 'zone', value: zone })}
                    style={[
                      styles.markerHitTarget,
                      { left: point.x - 28, top: point.y - 28 },
                    ]}
                  /> : null
                );
              })}
              {unpositionedZoneMarkers.map(({ zone, x, y, width }) => {
                const point = canvasPointToViewportPoint(
                  { x: x + width / 2, y: y + 34 },
                  pan,
                  zoom,
                  viewport,
                  viewHeight,
                );
                return (
                  !placingStandLocation && !placingZoneArea ? <Pressable
                    key={zone.zone.id}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel={getZoneAccessibilityLabel(
                      zone,
                      occupancyDataSource,
                      lastUpdatedAt,
                    )}
                    onPress={() => setSelectedItem({ kind: 'zone', value: zone })}
                    style={[
                      styles.markerHitTarget,
                      { left: point.x - 28, top: point.y - 28 },
                    ]}
                  /> : null
                );
              })}
            </View>
          </View>
          <Text style={styles.gestureHint}>
            {placingZoneArea
              ? 'Toca el plano para añadir o mover vértices de la sala.'
              : placingStandLocation
              ? 'Toca el plano para elegir la ubicación. Puedes ajustar el zoom y desplazarte antes de elegir.'
              : 'Arrastra el plano para desplazarte y usa + / − para el zoom.'}
          </Text>
          {mapImageUri && imageErrorUri === mapImageUri ? (
            <Text accessibilityRole="alert" style={styles.note}>
              No se pudo cargar el plano; se muestra el mapa vectorial.
            </Text>
          ) : null}
          <View style={styles.zoneStatusList}>
            {zones.map((zone) => (
              <Pressable
                key={zone.zone.id}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel={getZoneAccessibilityLabel(
                  zone,
                  occupancyDataSource,
                  lastUpdatedAt,
                )}
                onPress={() => setSelectedItem({ kind: 'zone', value: zone })}
                style={styles.zoneStatusItem}
              >
                <OccupancyIndicator level={zone.level} />
                <View style={styles.zoneStatusCopy}>
                  <Text style={styles.zoneStatusName}>{zone.zone.name}</Text>
                  <Text style={styles.zoneStatusDetail}>{getZoneOccupancySummary(zone)}</Text>
                </View>
              </Pressable>
            ))}
          </View>
          <Text style={styles.note}>
            Las salas antiguas sin área conservan su marcador; las salas nuevas se muestran como polígonos.
          </Text>
        </>
      )}

      <Modal
        animationType="slide"
        onRequestClose={() => setSelectedItem(null)}
        transparent
        visible={selectedItem !== null}
      >
        <View style={styles.modalScrim}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cerrar ficha"
            onPress={() => setSelectedItem(null)}
            style={StyleSheet.absoluteFill}
          />
          <View
            accessibilityViewIsModal
            onStartShouldSetResponder={() => true}
            style={styles.detailSheet}
          >
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetEyebrow}>
              {selectedItem?.kind === 'stand' ? 'ESTAND' : 'SALA'}
            </Text>
            <Text style={styles.sheetTitle}>
              {selectedItem?.kind === 'stand'
                ? selectedItem.value.name
                : selectedItem?.value.zone.name}
            </Text>
            {selectedItem?.kind === 'stand' ? (
              <Text style={styles.sheetDetail}>
                Posición en el plano: {selectedItem.value.map_x}, {selectedItem.value.map_y}
              </Text>
            ) : null}
            {selectedItem?.kind === 'zone' ? (
              <>
                <View style={styles.zoneDetailStatus}>
                  <OccupancyIndicator level={selectedItem.value.level} />
                  <Text style={styles.sheetDetail}>
                    {getZoneOccupancySummary(selectedItem.value)}
                  </Text>
                </View>
                <Text style={styles.sheetDetail}>
                  {getOccupancyFreshnessLabel(occupancyDataSource, lastUpdatedAt)}
                </Text>
              </>
            ) : null}
            {selectedItem ? (
              <LogrosFicha
                logros={logrosDeOrigen(
                  logros,
                  selectedItem.kind === 'stand'
                    ? { tipo: 'STAND', id: selectedItem.value.id }
                    : { tipo: 'SALA', id: selectedItem.value.zone.id },
                )}
              />
            ) : null}
            {managementMode && selectedItem?.kind === 'stand' && onEditStand ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Editar ubicación y datos del estand ${selectedItem.value.name}`}
                onPress={() => {
                  onEditStand(selectedItem.value);
                  setSelectedItem(null);
                }}
                style={styles.sheetEditButton}
              >
                <Text style={styles.sheetEditText}>Editar ubicación y datos</Text>
              </Pressable>
            ) : null}
            {managementMode && selectedItem?.kind === 'zone' && onEditZone ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Editar ubicación y datos de la sala ${selectedItem.value.zone.name}`}
                onPress={() => {
                  onEditZone(selectedItem.value.zone);
                  setSelectedItem(null);
                }}
                style={styles.sheetEditButton}
              >
                <Text style={styles.sheetEditText}>Editar ubicación y datos</Text>
              </Pressable>
            ) : null}
            {selectedItem?.kind === 'stand' &&
            onDeleteStand &&
            canDeleteStand?.(selectedItem.value) ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Borrar estand ${selectedItem.value.name}`}
                onPress={() => {
                  onDeleteStand(selectedItem.value);
                  setSelectedItem(null);
                }}
                style={styles.sheetDeleteButton}
              >
                <Text style={styles.sheetDeleteText}>Borrar</Text>
              </Pressable>
            ) : null}
            {selectedItem?.kind === 'zone' &&
            onDeleteZone &&
            canDeleteZone?.(selectedItem.value.zone) ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Borrar sala ${selectedItem.value.zone.name}`}
                onPress={() => {
                  onDeleteZone(selectedItem.value.zone);
                  setSelectedItem(null);
                }}
                style={styles.sheetDeleteButton}
              >
                <Text style={styles.sheetDeleteText}>Borrar</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cerrar ficha"
              onPress={() => setSelectedItem(null)}
              style={styles.sheetCloseButton}
            >
              <Text style={styles.sheetCloseText}>Cerrar</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

/** Logros del stand o la sala en la ficha: visibles para todos antes de conseguirlos. */
function LogrosFicha({ logros }: { logros: readonly EventAchievement[] }) {
  if (logros.length === 0) return null;
  return (
    <View accessibilityRole="list" style={styles.sheetLogros}>
      <Text style={styles.sheetLogrosTitle}>Logros ({logros.length})</Text>
      {logros.map((logro) => (
        <Text key={logro.id} style={styles.sheetDetail}>
          🏅 {logro.nombre}
          {logro.descripcion ? ` — ${logro.descripcion}` : ''}
        </Text>
      ))}
    </View>
  );
}

export function getOccupancyFreshnessLabel(
  source: OccupancyDataSource,
  lastUpdatedAt: string | null,
): string {
  if (source === 'realtime') {
    return 'Aforo en tiempo real';
  }
  if (source === 'demo') {
    return 'Datos de ejemplo · no sincronizados';
  }
  if (lastUpdatedAt === null) {
    return 'Aforo en caché · sin sincronización confirmada';
  }

  const updatedAt = new Date(lastUpdatedAt);
  if (Number.isNaN(updatedAt.getTime())) {
    return 'Aforo en caché · marca de actualización no válida';
  }
  return `Aforo en caché · última actualización ${updatedAt.toLocaleString('es-ES')}`;
}

function getZoneOccupancySummary(zone: ZoneOccupancy): string {
  const capacity = zone.current_capacity;
  const maximum = zone.zone.max_capacity;
  const percentage = zone.occupancy_percentage;
  if (
    zone.level === 'unavailable' ||
    percentage === null ||
    !Number.isFinite(percentage) ||
    !Number.isFinite(capacity) ||
    capacity < 0 ||
    !Number.isFinite(maximum) ||
    maximum <= 0
  ) {
    return getOccupancyStatus('unavailable').label;
  }
  return `${zone.current_capacity} / ${maximum} asistentes · ${getZoneStatusLabel(zone)} (${Math.round(percentage)}%)`;
}

function getZoneStatusLabel(zone: ZoneOccupancy): string {
  return getOccupancyStatus(zone.level).label;
}

function getZoneAccessibilityLabel(
  zone: ZoneOccupancy,
  source: OccupancyDataSource,
  lastUpdatedAt: string | null,
): string {
  return `Sala ${zone.zone.name}. ${getZoneOccupancySummary(zone)}. ${getOccupancyFreshnessLabel(source, lastUpdatedAt)}. Pulsa para ver la ficha.`;
}

function getPositionedStands(
  stands: readonly Stand[],
  frame: ContentFrame | null,
): ({ stand: Stand } & Point)[] {
  return stands.flatMap((stand) => {
    const coordinates = { map_x: stand.map_x, map_y: stand.map_y };
    const point = frame
      ? mapCoordinatesToFramePoint(coordinates, frame)
      : Number.isFinite(stand.map_x) && Number.isFinite(stand.map_y)
        ? mapCoordinatesToCanvasPoint(coordinates)
        : null;
    return point ? [{ stand, ...point }] : [];
  });
}

function areaToSvgPoints(area: readonly MapAreaPoint[], frame: ContentFrame): string | null {
  const points: string[] = [];
  for (const point of area) {
    const projected = mapCoordinatesToFramePoint(
      { map_x: point.x, map_y: point.y },
      frame,
    );
    if (!projected) return null;
    points.push(`${projected.x},${projected.y}`);
  }
  return points.length >= 2 ? points.join(' ') : null;
}

function clampPan(pan: Point, zoom: number, viewHeight: number): Point {
  const limitX = (MAP_VIEW_WIDTH * zoom) / 2;
  const limitY = (viewHeight * zoom) / 2;
  return {
    x: Math.min(limitX, Math.max(-limitX, pan.x)),
    y: Math.min(limitY, Math.max(-limitY, pan.y)),
  };
}

function truncate(value: string, maximumLength: number): string {
  return value.length > maximumLength ? `${value.slice(0, maximumLength - 1)}…` : value;
}

const styles = StyleSheet.create({
  container: { width: '100%' },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  headingCopy: { flex: 1, paddingRight: 8 },
  title: { color: colores.texto, fontSize: 17, fontFamily: fuentes.pixel },
  subtitle: { color: colores.textoSuave, fontSize: 11, marginTop: 3 },
  zoomControls: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  zoomButton: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colores.superficie,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colores.bordeControl,
  },
  disabledButton: { opacity: 0.5 },
  zoomButtonText: { color: colores.primario, fontSize: 15, fontFamily: fuentes.pixel, lineHeight: 24 },
  zoomValue: { minWidth: 40, color: colores.textoSuave, fontSize: 11, textAlign: 'center' },
  freshnessLabel: { color: colores.textoSuave, fontSize: 10, marginBottom: 8 },
  markerHitTarget: {
    position: 'absolute',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'transparent',
  },
  demoNotice: { color: colores.aviso, fontSize: 10, marginBottom: 8 },
  mapFrame: {
    width: '100%',
    height: 310,
    overflow: 'hidden',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colores.bordeControl,
    backgroundColor: colores.superficieAlta,
  },
  gestureHint: { color: colores.textoSuave, fontSize: 10, marginTop: 7 },
  zoneStatusList: { gap: 7, marginTop: 9 },
  zoneStatusItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colores.bordeControl,
    backgroundColor: colores.superficie,
  },
  zoneStatusCopy: { flex: 1, marginLeft: 9 },
  zoneStatusName: { color: colores.texto, fontSize: 12, fontWeight: '700' },
  zoneStatusDetail: { color: colores.textoSuave, fontSize: 11, marginTop: 2 },
  zoneDetailStatus: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  note: { color: colores.textoSuave, fontSize: 10, lineHeight: 15, marginTop: 5 },
  emptyState: {
    minHeight: 190,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 22,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colores.borde,
    borderRadius: 2,
    backgroundColor: colores.superficieAlta,
  },
  emptyTitle: { color: colores.texto, fontSize: 14, fontWeight: '700', textAlign: 'center', marginTop: 10 },
  emptyDescription: { color: colores.textoSuave, fontSize: 11, lineHeight: 16, textAlign: 'center', marginTop: 5 },
  modalScrim: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(13, 30, 26, 0.38)',
  },
  detailSheet: {
    paddingHorizontal: 22,
    paddingTop: 13,
    paddingBottom: 28,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: colores.superficie,
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: colores.superficieAlta,
    alignSelf: 'center',
    marginBottom: 18,
  },
  sheetEyebrow: { color: colores.primario, fontSize: 10, fontWeight: '700', letterSpacing: 0.8 },
  sheetTitle: { color: colores.texto, fontSize: 22, fontFamily: fuentes.pixel, marginTop: 5 },
  sheetLogros: { marginTop: 10 },
  sheetLogrosTitle: { color: colores.texto, fontSize: 13, fontWeight: '700' },
  sheetDetail: { color: colores.textoSuave, fontSize: 13, lineHeight: 20, marginTop: 8 },
  sheetCloseButton: {
    alignItems: 'center',
    paddingVertical: 13,
    borderRadius: 2,
    backgroundColor: colores.superficieAlta,
    marginTop: 20,
  },
  sheetEditButton: {
    alignItems: 'center',
    paddingVertical: 13,
    borderRadius: 2,
    backgroundColor: colores.primario,
    marginTop: 16,
  },
  sheetEditText: { color: colores.sobreNeon, fontSize: 14, fontWeight: '700' },
  sheetDeleteButton: {
    alignItems: 'center',
    paddingVertical: 13,
    borderRadius: 2,
    backgroundColor: colores.peligro,
    marginTop: 10,
  },
  sheetDeleteText: { color: colores.sobreNeon, fontSize: 14, fontWeight: '700' },
  sheetCloseText: { color: colores.primario, fontSize: 14, fontWeight: '700' },
});
