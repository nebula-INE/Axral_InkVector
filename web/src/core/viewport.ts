export type CanvasViewport = {
  zoom: number;
  panX: number;
  panY: number;
};

export type ViewportPoint = {
  x: number;
  y: number;
};

export const MIN_CANVAS_ZOOM = 0.1;
export const MAX_CANVAS_ZOOM = 8;

export function clampCanvasZoom(value: number, fallback = 1): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(MAX_CANVAS_ZOOM, Math.max(MIN_CANVAS_ZOOM, value));
}

/**
 * Changes zoom while keeping the document point beneath the screen anchor fixed.
 * renderedOrigin is the current transformed top-left corner of the SVG element.
 */
export function zoomViewportAt(
  viewport: CanvasViewport,
  requestedZoom: number,
  anchor: ViewportPoint,
  renderedOrigin: ViewportPoint
): CanvasViewport {
  const currentZoom = clampCanvasZoom(viewport.zoom);
  const zoom = clampCanvasZoom(requestedZoom, currentZoom);
  const ratio = zoom / currentZoom;
  return {
    zoom,
    panX: viewport.panX + (anchor.x - renderedOrigin.x) * (1 - ratio),
    panY: viewport.panY + (anchor.y - renderedOrigin.y) * (1 - ratio)
  };
}
