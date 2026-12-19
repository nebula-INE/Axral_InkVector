export interface VectorPath {
  id: string;
  d: string;
  stroke: string;
  strokeWidth: number;
  fill: string;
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

export function createDocument(width = 1200, height = 800): VectorDocument {
  return {
    version: 1,
    width,
    height,
    layers: [{ id: "layer-1", name: "レイヤー 1", visible: true, locked: false, opacity: 1, paths: [] }]
  };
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
      `<path d="${escapeAttribute(path.d)}" stroke="${escapeAttribute(path.stroke)}" stroke-width="${path.strokeWidth}" fill="${escapeAttribute(path.fill)}" opacity="${layer.opacity}"/>`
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
