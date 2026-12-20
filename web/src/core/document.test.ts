import { describe, expect, it } from "vitest";
import {
  addLayer,
  createDocument,
  createLayer,
  moveLayer,
  pathDataFromPoints,
  pathDataForShape,
  removeLayer,
  removePath,
  duplicatePath,
  serializeSvg,
  translatePath,
  updateLayer,
  updatePath
} from "./document";

describe("InkVector document foundation", () => {
  it("creates a valid empty document with one editable layer", () => {
    const document = createDocument(640, 480);
    expect(document.version).toBe(1);
    expect(document.width).toBe(640);
    expect(document.layers).toHaveLength(1);
    expect(document.layers[0].visible).toBe(true);
  });

  it("adds layers and rejects duplicate ids", () => {
    const document = createDocument();
    const layer = createLayer("layer-2", "背景");
    const updated = addLayer(document, layer);
    expect(updated.layers.map((item) => item.name)).toEqual(["レイヤー 1", "背景"]);
    expect(addLayer(updated, layer)).toBe(updated);
  });

  it("updates layer properties and clamps opacity", () => {
    const document = addLayer(createDocument(), createLayer("layer-2", "線画"));
    const updated = updateLayer(document, "layer-2", {
      name: "主線",
      visible: false,
      locked: true,
      opacity: 1.5
    });
    expect(updated.layers[1]).toMatchObject({
      name: "主線", visible: false, locked: true, opacity: 1
    });
    expect(updateLayer(updated, "missing", { visible: true })).toBe(updated);
  });

  it("moves layers without changing their identities", () => {
    const document = addLayer(createDocument(), createLayer("layer-2", "上のレイヤー"));
    const moved = moveLayer(document, "layer-1", "up");
    expect(moved.layers.map((layer) => layer.id)).toEqual(["layer-2", "layer-1"]);
    expect(moveLayer(moved, "layer-1", "up")).toBe(moved);
    expect(moveLayer(moved, "missing", "down")).toBe(moved);
  });

  it("removes a layer but never leaves a document without layers", () => {
    const document = addLayer(createDocument(), createLayer("layer-2", "削除対象"));
    expect(removeLayer(document, "layer-2").layers).toHaveLength(1);
    expect(removeLayer(createDocument(), "layer-1").layers).toHaveLength(1);
  });

  it("moves, duplicates, updates, and removes individual paths", () => {
    const document = createDocument();
    document.layers[0].paths.push({
      id: "path-1", d: "M 0 0 L 10 10", stroke: "#222", strokeWidth: 2, fill: "none"
    });

    const moved = translatePath(document, "layer-1", "path-1", 5, -3);
    expect(moved.layers[0].paths[0]).toMatchObject({ offsetX: 5, offsetY: -3 });
    expect(translatePath(moved, "layer-1", "path-1", Number.NaN, 1)).toBe(moved);

    const updated = updatePath(moved, "layer-1", "path-1", { stroke: "#ff0000" });
    expect(updated.layers[0].paths[0].stroke).toBe("#ff0000");
    expect(updatePath(updated, "missing", "path-1", { stroke: "#000" })).toBe(updated);

    const duplicated = duplicatePath(updated, "layer-1", "path-1", "path-2");
    expect(duplicated.layers[0].paths).toHaveLength(2);
    expect(duplicated.layers[0].paths[1]).toMatchObject({
      id: "path-2", offsetX: 17, offsetY: 9, d: "M 0 0 L 10 10"
    });
    expect(duplicatePath(duplicated, "layer-1", "path-1", "path-2")).toBe(duplicated);

    const removed = removePath(duplicated, "layer-1", "path-1");
    expect(removed.layers[0].paths.map((path) => path.id)).toEqual(["path-2"]);
    expect(removePath(removed, "layer-1", "missing")).toBe(removed);
  });

  it("updates object appearance and clamps stroke width", () => {
    const document = createDocument();
    document.layers[0].paths.push({
      id: "path-1", d: "M 0 0 L 10 10", stroke: "#222", strokeWidth: 2, fill: "none"
    });

    const styled = updatePath(document, "layer-1", "path-1", {
      stroke: "#ff0000", fill: "#00ff00", strokeWidth: 200
    });
    expect(styled.layers[0].paths[0]).toMatchObject({
      stroke: "#ff0000", fill: "#00ff00", strokeWidth: 128
    });
    expect(updatePath(styled, "layer-1", "path-1", { strokeWidth: 0 }).layers[0].paths[0].strokeWidth).toBe(0.1);
    expect(updatePath(styled, "layer-1", "path-1", { strokeWidth: Number.NaN })
      .layers[0].paths[0].strokeWidth).toBe(128);
  });

  it("does not permit object edits on locked layers", () => {
    const document = createDocument();
    document.layers[0].locked = true;
    document.layers[0].paths.push({
      id: "path-1", d: "M 0 0", stroke: "#222", strokeWidth: 2, fill: "none"
    });
    expect(translatePath(document, "layer-1", "path-1", 2, 2)).toBe(document);
    expect(removePath(document, "layer-1", "path-1")).toBe(document);
    expect(duplicatePath(document, "layer-1", "path-1", "path-2")).toBe(document);
    expect(updatePath(document, "layer-1", "path-1", { stroke: "#f00" })).toBe(document);
  });

  it("converts pointer samples to smooth quadratic SVG path data", () => {
    expect(pathDataFromPoints([])).toBe("");
    expect(pathDataFromPoints([{ x: 1, y: 2 }])).toBe("M 1.00 2.00");
    expect(pathDataFromPoints([{ x: 1, y: 2 }, { x: 3.14159, y: 4 }]))
      .toBe("M 1.00 2.00 L 3.14 4.00");
    expect(pathDataFromPoints([
      { x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 10 }
    ])).toBe("M 0.00 0.00 Q 10.00 10.00 15.00 10.00 L 20.00 10.00");
  });


  it("creates rectangle, ellipse, and line SVG path data from drag bounds", () => {
    const start = { x: 20, y: 30 };
    const end = { x: 80, y: 90 };
    expect(pathDataForShape("rectangle", start, end))
      .toBe("M 20.00 30.00 H 80.00 V 90.00 H 20.00 Z");
    expect(pathDataForShape("ellipse", start, end))
      .toBe("M 20.00 60.00 A 30.00 30.00 0 1 0 80.00 60.00 A 30.00 30.00 0 1 0 20.00 60.00 Z");
    expect(pathDataForShape("line", start, end)).toBe("M 20.00 30.00 L 80.00 90.00");
    expect(pathDataForShape("rectangle", start, { x: 20, y: 90 })).toBe("");
    expect(pathDataForShape("ellipse", start, start)).toBe("");
    expect(pathDataForShape("line", start, start)).toBe("");
  });

  it("serializes visible layer paths as SVG and omits hidden layers", () => {
    const document = createDocument(100, 80);
    document.layers[0].paths.push({
      id: "p1", d: "M 1 2 L 3 4", stroke: "#222222", strokeWidth: 2, fill: "none"
    });
    const hidden = { ...document.layers[0], id: "layer-2", visible: false, paths: [
      { id: "p2", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none" }
    ] };
    document.layers.push(hidden);
    const svg = serializeSvg(document);
    expect(svg).toContain('width="100" height="80"');
    expect(svg).toContain('d="M 1 2 L 3 4"');
    expect(svg).not.toContain('d="M 0 0"');
  });

  it("preserves object translation when serializing SVG", () => {
    const document = createDocument();
    document.layers[0].paths.push({
      id: "translated", d: "M 1 2", stroke: "#222", strokeWidth: 2, fill: "none",
      offsetX: 12.5, offsetY: -4
    });
    expect(serializeSvg(document)).toContain('transform="translate(12.5 -4)"');
  });

  it("escapes SVG attribute values", () => {
    const document = createDocument();
    document.layers[0].paths.push({
      id: "p1", d: 'M 0 0" onload="alert(1)', stroke: "#000", strokeWidth: 1, fill: "none"
    });
    expect(serializeSvg(document)).toContain("&quot; onload=&quot;");
  });
});
