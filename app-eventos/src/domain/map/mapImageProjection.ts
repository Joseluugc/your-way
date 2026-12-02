import type { MapCoordinates } from './mapTypes';

export interface ContentFrame {
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
}

export interface ProjectionPoint {
  x: number;
  y: number;
}

export function calculateContainFrame(
  viewportWidth: number,
  viewportHeight: number,
  imageWidth: number,
  imageHeight: number,
): ContentFrame | null {
  if (
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    imageWidth <= 0 ||
    imageHeight <= 0
  ) {
    return null;
  }

  const scale = Math.min(viewportWidth / imageWidth, viewportHeight / imageHeight);
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return {
    offsetX: (viewportWidth - width) / 2,
    offsetY: (viewportHeight - height) / 2,
    width,
    height,
  };
}

export function mapCoordinatesToFramePoint(
  coordinates: MapCoordinates,
  frame: ContentFrame,
): ProjectionPoint | null {
  if (
    !Number.isFinite(coordinates.map_x) ||
    !Number.isFinite(coordinates.map_y) ||
    coordinates.map_x < 0 ||
    coordinates.map_x > 100 ||
    coordinates.map_y < 0 ||
    coordinates.map_y > 100
  ) {
    return null;
  }
  return {
    x: frame.offsetX + (coordinates.map_x / 100) * frame.width,
    y: frame.offsetY + (coordinates.map_y / 100) * frame.height,
  };
}

export function framePointToMapCoordinates(
  point: ProjectionPoint,
  frame: ContentFrame,
): MapCoordinates | null {
  const right = frame.offsetX + frame.width;
  const bottom = frame.offsetY + frame.height;
  if (
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    point.x < frame.offsetX ||
    point.x > right ||
    point.y < frame.offsetY ||
    point.y > bottom ||
    frame.width <= 0 ||
    frame.height <= 0
  ) {
    return null;
  }
  return {
    map_x: ((point.x - frame.offsetX) / frame.width) * 100,
    map_y: ((point.y - frame.offsetY) / frame.height) * 100,
  };
}
