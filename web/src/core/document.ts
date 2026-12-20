export interface VectorPath {
  id: string;
  d: string;
  stroke: string;
  strokeWidth: number;
  fill: string;
  offsetX?: number;
  offsetY?: number;
}

export interface VectorLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  paths: VectorPath[];
}

export interface VectorDocument {
  version: 1;
  width: number;
  height: number;
  layers: VectorLayer[];
}

export type LayerMoveDirection = "up" | "down";
export type LayerUpdates = Partial<Pick<VectorLayer, "name" | "visible" | "locked" | "opacity">>;
export type PathUpdates = Partial<Pick<VectorPath, "d" | "stroke" | "strokeWidth" | "fill" | "offsetX" | "offsetY">>;

export function createLayer(id: string, name: string): VectorLayer {
  return { id, name, visible: true, locked: false, opacity: 1, paths: [] };
}

export function createDocument(width = 1200, height = 800): VectorDocument {
  return {
    version: 1,
    width,
    height,
    layers: [createLayer("layer-1", "レイヤー 1")]
  };
}

export function addLayer(document: VectorDocument, layer: VectorLayer): VectorDocument {
  if (document.layers.some((item) => item.id === layer.id)) return document;
  return { ...document, layers: [...document.layers, layer] };
}

export function updateLayer(
  document: VectorDocument,
  layerId: string,
  updates: LayerUpdates
): VectorDocument {
  if (!document.layers.some((layer) => layer.id === layerId)) return document;
  const safeUpdates = updates.opacity === undefined
    ? updates
    : { ...updates, opacity: Math.max(0, Math.min(1, updates.opacity)) };
  return {
    ...document,
    layers: document.layers.map((layer) =>
      layer.id === layerId ? { ...layer, ...safeUpdates } : layer
    )
  };
}

export function updatePath(
  document: VectorDocument,
  layerId: string,
  pathId: string,
  updates: PathUpdates
): VectorDocument {
  const layer = document.layers.find((item) => item.id === layerId);
  if (!layer || layer.locked || !layer.paths.some((path) => path.id === pathId)) return document;
  return {
    ...document,
    layers: document.layers.map((item) => item.id === layerId
      ? { ...item, paths: item.paths.map((path) => path.id === pathId ? { ...path, ...updates } : path) }
      : item)
  };
}

export function translatePath(
  document: VectorDocument,
  layerId: string,
  pathId: string,
  deltaX: number,
  deltaY: number
): VectorDocument {
  if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return document;
  const path = document.layers.find((layer) => layer.id === layerId)?.paths.find((item) => item.id === pathId);
  if (!path) return document;
  return updatePath(document, layerId, pathId, {
    offsetX: (path.offsetX ?? 0) + deltaX,
    offsetY: (path.offsetY ?? 0) + deltaY
  });
}

export function removePath(document: VectorDocument, layerId: string, pathId: string): VectorDocument {
  const layer = document.layers.find((item) => item.id === layerId);
  if (!layer || layer.locked || !layer.paths.some((path) => path.id === pathId)) return document;
  return {
    ...document,
    layers: document.layers.map((item) => item.id === layerId
      ? { ...item, paths: item.paths.filter((path) => path.id !== pathId) }
      : item)
  };
}

export function duplicatePath(
  document: VectorDocument,
  layerId: string,
  pathId: string,
  newPathId: string
): VectorDocument {
  const layer = document.layers.find((item) => item.id === layerId);
  const source = layer?.paths.find((path) => path.id === pathId);
  if (!layer || layer.locked || !source || layer.paths.some((path) => path.id === newPathId)) return document;
  const copy: VectorPath = {
    ...source,
    id: newPathId,
    offsetX: (source.offsetX ?? 0) + 12,
    offsetY: (source.offsetY ?? 0) + 12
  };
  return {
    ...document,
    layers: document.layers.map((item) => item.id === layerId
      ? { ...item, paths: [...item.paths, copy] }
      : item)
  };
}

export function removeLayer(document: VectorDocument, layerId: string): VectorDocument {
  if (document.layers.length <= 1 || !document.layers.some((layer) => layer.id === layerId)) {
    return document;
  }
  return { ...document, layers: document.layers.filter((layer) => layer.id !== layerId) };
}

export function moveLayer(
  document: VectorDocument,
  layerId: string,
  direction: LayerMoveDirection
): VectorDocument {
  const index = document.layers.findIndex((layer) => layer.id === layerId);
  const targetIndex = index + (direction === "up" ? 1 : -1);
  if (index < 0 || targetIndex < 0 || targetIndex >= document.layers.length) return document;

  const layers = [...document.layers];
  [layers[index], layers[targetIndex]] = [layers[targetIndex], layers[index]];
  return { ...document, layers };
}

export function pathDataFromPoints(points: ReadonlyArray<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  return points.map((point, index) =>
    `${index === 0 ? "M" : "L"} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`
  ).join(" ");
}

export function serializeSvg(document: VectorDocument): string {
  const paths = document.layers
    .filter((layer) => layer.visible)
    .flatMap((layer) => layer.paths.map((path) =>
      `<path d="${escapeAttribute(path.d)}" stroke="${escapeAttribute(path.stroke)}" stroke-width="${path.strokeWidth}" fill="${escapeAttribute(path.fill)}" opacity="${layer.opacity}"${(path.offsetX ?? 0) !== 0 || (path.offsetY ?? 0) !== 0 ? ` transform="translate(${path.offsetX ?? 0} ${path.offsetY ?? 0})"` : ""}/>`
    )).join("\n  ");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkvector="https://axral.com/inkvector" width="${document.width}" height="${document.height}" viewBox="0 0 ${document.width} ${document.height}" inkvector:version="${document.version}">`,
    `  ${paths}`,
    "</svg>"
  ].join("\n");
}

function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
