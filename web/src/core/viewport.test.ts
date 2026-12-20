import { describe, expect, it } from "vitest";
import {
  clampCanvasZoom,
  MAX_CANVAS_ZOOM,
  MIN_CANVAS_ZOOM,
  zoomViewportAt
} from "./viewport";

describe("canvas viewport", () => {
  it("clamps zoom to the supported range and handles non-finite input", () => {
    expect(clampCanvasZoom(0.01)).toBe(MIN_CANVAS_ZOOM);
    expect(clampCanvasZoom(20)).toBe(MAX_CANVAS_ZOOM);
    expect(clampCanvasZoom(Number.NaN, 2.5)).toBe(2.5);
    expect(clampCanvasZoom(Number.POSITIVE_INFINITY, 1.25)).toBe(1.25);
  });

  it("keeps the point under the pointer fixed while zooming", () => {
    const viewport = { zoom: 1.5, panX: 20, panY: -10 };
    const pointer = { x: 420, y: 350 };
    const origin = { x: 300, y: 200 };
    const next = zoomViewportAt(viewport, 2.25, pointer, origin);

    const localBefore = {
      x: (pointer.x - origin.x) / viewport.zoom,
      y: (pointer.y - origin.y) / viewport.zoom
    };
    const nextOrigin = {
      x: origin.x + next.panX - viewport.panX,
      y: origin.y + next.panY - viewport.panY
    };
    expect(next.zoom).toBe(2.25);
    expect(nextOrigin.x + localBefore.x * next.zoom).toBeCloseTo(pointer.x);
    expect(nextOrigin.y + localBefore.y * next.zoom).toBeCloseTo(pointer.y);
  });

  it("keeps the viewport unchanged when a requested zoom is invalid", () => {
    const viewport = { zoom: 1.75, panX: 12, panY: -6 };
    expect(zoomViewportAt(viewport, Number.NaN, { x: 1, y: 2 }, { x: 0, y: 0 }))
      .toEqual(viewport);
  });

  it("does not mutate the original viewport", () => {
    const viewport = { zoom: 1, panX: 0, panY: 0 };
    zoomViewportAt(viewport, 2, { x: 100, y: 100 }, { x: 0, y: 0 });
    expect(viewport).toEqual({ zoom: 1, panX: 0, panY: 0 });
  });
});
