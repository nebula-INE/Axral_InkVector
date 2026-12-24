import { describe, expect, it } from "vitest";
import {
  addLayer,
  alignPaths,
  buildPathGroupTree,
  createDocument,
  createLayer,
  getPathAlignmentDeltas,
  getPathsIntersectingBounds,
  getEditablePathAnchors,
  getEditablePathHandles,
  insertPathAnchorAtPoint,
  removePathAnchor,
  movePathAnchor,
  movePathHandle,
  expandGroupedPathReferences,
  getPathGroupId,
  getPathGroupIds,
  groupPaths,
  ungroupPaths,
  moveLayer,
  pathDataFromPoints,
  pathDataForShape,
  removeLayer,
  removePath,
  duplicatePath,
  serializeSvg,
  setPathsOffsets,
  setPathsGroupHierarchy,
  translatePath,
  updateLayer,
  updatePath
} from "./document";

describe("InkVector document foundation", () => {

  it("lists editable path anchors for M, Q, L, H and V commands", () => {
    expect(getEditablePathAnchors("M 0 0 Q 10 20 20 0 L 30 10")).toEqual([
      { index: 0, x: 0, y: 0 },
      { index: 1, x: 20, y: 0 },
      { index: 2, x: 30, y: 10 }
    ]);
    expect(getEditablePathAnchors("M 10 10 H 40 V 50")).toEqual([
      { index: 0, x: 10, y: 10 },
      { index: 1, x: 40, y: 10 },
      { index: 2, x: 40, y: 50 }
    ]);
  });


  it("keeps explicit move commands as separate subpaths", () => {
    expect(getEditablePathAnchors("M 0 0 L 10 0 M 20 20 L 30 20")).toEqual([
      { index: 0, x: 0, y: 0 },
      { index: 1, x: 10, y: 0 },
      { index: 2, x: 20, y: 20 },
      { index: 3, x: 30, y: 20 }
    ]);
  });

  it("moves an anchor and keeps its incoming quadratic or cubic handle attached", () => {
    expect(movePathAnchor("M 0 0 Q 10 20 20 0 L 30 10", 1, 25, 5))
      .toBe("M 0 0 Q 15 25 25 5 L 30 10");
    expect(movePathAnchor("M 0 0 C 5 0 10 10 15 10", 1, 20, 20))
      .toBe("M 0 0 C 5 0 15 20 20 20");
  });

  it("exposes quadratic and cubic Bézier control handles with their anchor points", () => {
    expect(getEditablePathHandles("M 0 0 Q 10 20 20 0 C 25 0 30 10 40 10")).toEqual([
      { index: 1, role: "quadratic-control", x: 10, y: 20, anchorX: 0, anchorY: 0 },
      { index: 2, role: "cubic-control1", x: 25, y: 0, anchorX: 20, anchorY: 0 },
      { index: 2, role: "cubic-control2", x: 30, y: 10, anchorX: 40, anchorY: 10 }
    ]);
  });

  it("moves Bézier control handles independently from path anchors", () => {
    expect(movePathHandle("M 0 0 Q 10 20 20 0", 1, "quadratic-control", 8, 18))
      .toBe("M 0 0 Q 8 18 20 0");
    expect(movePathHandle("M 0 0 C 5 0 10 10 15 10", 1, "cubic-control2", 12, 14))
      .toBe("M 0 0 C 5 0 12 14 15 10");
    expect(movePathHandle("M 0 0 L 10 10", 1, "quadratic-control", 2, 2)).toBeNull();
  });

  it("inserts anchors by splitting lines and quadratic/cubic Bézier segments", () => {
    const line = insertPathAnchorAtPoint("M 0 0 L 100 0", 50, 1);
    expect(line).toEqual({ d: "M 0 0 L 50 0 L 100 0", index: 2, x: 50, y: 0 });

    const quadratic = insertPathAnchorAtPoint("M 0 0 Q 50 100 100 0", 50, 50);
    expect(quadratic?.index).toBe(2);
    expect(quadratic?.x).toBeCloseTo(50, 1);
    expect(quadratic?.y).toBeCloseTo(50, 1);
    expect(quadratic?.d).toContain("Q");

    const cubic = insertPathAnchorAtPoint("M 0 0 C 0 100 100 100 100 0", 50, 75);
    expect(cubic?.index).toBe(2);
    expect(cubic?.x).toBeCloseTo(50, 1);
    expect(cubic?.y).toBeCloseTo(75, 1);
    expect(cubic?.d).toContain("C");
  });

  it("rejects anchor insertion far from a segment and removes non-initial anchors", () => {
    expect(insertPathAnchorAtPoint("M 0 0 L 10 0", 200, 200)).toBeNull();
    expect(removePathAnchor("M 0 0 L 10 0 L 20 0", 1)).toBe("M 0 0 L 20 0");
    expect(removePathAnchor("M 0 0 L 10 0", 0)).toBeNull();
    expect(removePathAnchor("M 0 0 L 10 0", 1)).toBeNull();
  });

  it("normalizes relative commands and rejects unsupported arc paths safely", () => {
    expect(getEditablePathAnchors("m 10 10 h 20 v 10")).toEqual([
      { index: 0, x: 10, y: 10 },
      { index: 1, x: 30, y: 10 },
      { index: 2, x: 30, y: 20 }
    ]);
    expect(getEditablePathAnchors("M 10 10 A 5 5 0 0 1 20 20")).toBeNull();
    expect(movePathAnchor("M 10 10 A 5 5 0 0 1 20 20", 0, 0, 0)).toBeNull();
  });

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

  it("groups selected paths, expands group selection, and ungroups every member", () => {
    const document = createDocument();
    document.layers[0].paths.push(
      { id: "path-a", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none" },
      { id: "path-b", d: "M 1 1", stroke: "#f00", strokeWidth: 3, fill: "#fff" },
      { id: "path-c", d: "M 2 2", stroke: "#00f", strokeWidth: 2, fill: "none" }
    );
    const references = [
      { layerId: "layer-1", pathId: "path-a" },
      { layerId: "layer-1", pathId: "path-b" }
    ];
    const grouped = groupPaths(document, references, "group-1");
    expect(grouped.layers[0].paths.slice(0, 2).map((path) => path.groupId))
      .toEqual(["group-1", "group-1"]);
    expect(grouped.layers[0].paths[1]).toMatchObject({
      d: "M 1 1", stroke: "#f00", strokeWidth: 3, fill: "#fff"
    });
    expect(getPathGroupId(grouped, references[0])).toBe("group-1");
    expect(expandGroupedPathReferences(grouped, [references[0]])).toEqual(references);
    expect(groupPaths(grouped, references, "group-1")).toBe(grouped);

    const ungrouped = ungroupPaths(grouped, [references[0]]);
    expect(ungrouped.layers[0].paths.slice(0, 2).every((path) => path.groupId === undefined)).toBe(true);
    expect(ungrouped.layers[0].paths[2].groupId).toBeUndefined();
    expect(ungroupPaths(ungrouped, references)).toBe(ungrouped);

    const secondLayer = createLayer("layer-2", "別レイヤー");
    secondLayer.paths.push({
      id: "path-other", d: "M 5 5", stroke: "#000", strokeWidth: 1, fill: "none", groupId: "group-1"
    });
    const separateGroups = { ...grouped, layers: [...grouped.layers, secondLayer] };
    expect(expandGroupedPathReferences(separateGroups, [references[0]])).toEqual(references);

    const locked = {
      ...grouped,
      layers: grouped.layers.map((layer) => ({ ...layer, locked: true }))
    };
    expect(ungroupPaths(locked, [references[0]])).toBe(locked);
  });

  it("rejects groups spanning layers or containing locked or missing paths", () => {
    const document = createDocument();
    document.layers[0].paths.push(
      { id: "path-a", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none" },
      { id: "path-b", d: "M 1 1", stroke: "#000", strokeWidth: 1, fill: "none" }
    );
    const otherLayer = createLayer("layer-2", "別レイヤー");
    otherLayer.paths.push({ id: "path-c", d: "M 2 2", stroke: "#000", strokeWidth: 1, fill: "none" });
    document.layers.push(otherLayer);
    expect(groupPaths(document, [
      { layerId: "layer-1", pathId: "path-a" },
      { layerId: "layer-2", pathId: "path-c" }
    ], "cross-layer")).toBe(document);
    document.layers[0].locked = true;
    expect(groupPaths(document, [
      { layerId: "layer-1", pathId: "path-a" },
      { layerId: "layer-1", pathId: "path-b" }
    ], "locked")).toBe(document);
    document.layers[0].locked = false;
    expect(groupPaths(document, [
      { layerId: "layer-1", pathId: "path-a" },
      { layerId: "layer-1", pathId: "missing" }
    ], "missing")).toBe(document);
  });

  it("supports nested groups, selects descendants, and ungroups one hierarchy level at a time", () => {
    const document = createDocument();
    document.layers[0].paths.push(
      { id: "path-a", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none" },
      { id: "path-b", d: "M 1 1", stroke: "#000", strokeWidth: 1, fill: "none" },
      { id: "path-c", d: "M 2 2", stroke: "#000", strokeWidth: 1, fill: "none" }
    );
    const a = { layerId: "layer-1", pathId: "path-a" };
    const b = { layerId: "layer-1", pathId: "path-b" };
    const c = { layerId: "layer-1", pathId: "path-c" };
    const child = groupPaths(document, [a, b], "child-group");
    const nested = groupPaths(child, [a, b, c], "outer-group");

    expect(getPathGroupIds(nested, a)).toEqual(["outer-group", "child-group"]);
    expect(getPathGroupIds(nested, c)).toEqual(["outer-group"]);
    expect(getPathGroupId(nested, a)).toBe("child-group");
    expect(expandGroupedPathReferences(nested, [a])).toEqual([a, b]);
    expect(expandGroupedPathReferences(nested, [c])).toEqual([a, b, c]);

    const outerUngrouped = ungroupPaths(nested, expandGroupedPathReferences(nested, [c]));
    expect(getPathGroupIds(outerUngrouped, a)).toEqual(["child-group"]);
    expect(getPathGroupIds(outerUngrouped, b)).toEqual(["child-group"]);
    expect(getPathGroupIds(outerUngrouped, c)).toEqual([]);

    const childUngrouped = ungroupPaths(nested, [a]);
    expect(getPathGroupIds(childUngrouped, a)).toEqual(["outer-group"]);
    expect(getPathGroupIds(childUngrouped, b)).toEqual(["outer-group"]);
    expect(getPathGroupIds(childUngrouped, c)).toEqual(["outer-group"]);

    const fullyUngrouped = ungroupPaths(childUngrouped, [c]);
    expect(getPathGroupIds(fullyUngrouped, a)).toEqual([]);
    expect(getPathGroupIds(fullyUngrouped, b)).toEqual([]);
    expect(getPathGroupIds(fullyUngrouped, c)).toEqual([]);
  });

  it("reassigns every level of a duplicated group hierarchy independently", () => {
    const document = createDocument();
    document.layers[0].paths.push(
      {
        id: "path-a", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none",
        parentGroupIds: ["outer"], groupId: "inner"
      },
      {
        id: "path-b", d: "M 1 1", stroke: "#000", strokeWidth: 1, fill: "none",
        parentGroupIds: ["outer"], groupId: "inner"
      }
    );
    const duplicated = {
      ...document,
      layers: document.layers.map((layer) => ({
        ...layer,
        paths: [...layer.paths, ...layer.paths.map((path) => ({ ...path, id: `copy-${path.id}` }))]
      }))
    };
    const remapped = setPathsGroupHierarchy(duplicated, [
      { layerId: "layer-1", pathId: "copy-path-a", groupIds: ["outer-copy", "inner-copy"] },
      { layerId: "layer-1", pathId: "copy-path-b", groupIds: ["outer-copy", "inner-copy"] }
    ]);
    expect(getPathGroupIds(remapped, { layerId: "layer-1", pathId: "copy-path-a" }))
      .toEqual(["outer-copy", "inner-copy"]);
    expect(getPathGroupIds(remapped, { layerId: "layer-1", pathId: "path-a" }))
      .toEqual(["outer", "inner"]);
  });

  it("builds an ordered nested group tree with descendant path counts", () => {
    const document = createDocument();
    document.layers[0].paths.push(
      {
        id: "path-a", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none",
        parentGroupIds: ["outer"], groupId: "inner"
      },
      {
        id: "path-b", d: "M 1 1", stroke: "#000", strokeWidth: 1, fill: "none",
        groupId: "outer"
      },
      {
        id: "path-c", d: "M 2 2", stroke: "#000", strokeWidth: 1, fill: "none",
        groupId: "separate"
      }
    );

    expect(buildPathGroupTree(document.layers[0])).toEqual([
      {
        id: "outer",
        pathIds: ["path-a", "path-b"],
        children: [{ id: "inner", pathIds: ["path-a"], children: [] }]
      },
      { id: "separate", pathIds: ["path-c"], children: [] }
    ]);
  });

  it("serializes nested group ancestry as nested SVG group elements", () => {
    const document = createDocument();
    document.layers[0].paths.push(
      {
        id: "path-a", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none",
        parentGroupIds: ["outer-group"], groupId: "inner-group"
      },
      {
        id: "path-b", d: "M 1 1", stroke: "#000", strokeWidth: 1, fill: "none",
        groupId: "outer-group"
      }
    );
    const svg = serializeSvg(document);
    const outerIndex = svg.indexOf('<g data-inkvector-group="outer-group">');
    const innerIndex = svg.indexOf('<g data-inkvector-group="inner-group">');
    expect(outerIndex).toBeGreaterThan(-1);
    expect(innerIndex).toBeGreaterThan(outerIndex);
    expect(svg.match(/<g data-inkvector-group=/g)).toHaveLength(2);
    expect(svg.split("</g>").length - 1).toBe(2);
  });

  it("serializes grouped paths as SVG group elements and preserves each path style", () => {
    const document = createDocument();
    document.layers[0].paths.push(
      { id: "path-a", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none", groupId: "group-a" },
      { id: "path-b", d: "M 1 1", stroke: "#f00", strokeWidth: 3, fill: "#fff", groupId: "group-a" }
    );
    const svg = serializeSvg(document);
    expect(svg).toContain('<g data-inkvector-group="group-a">');
    expect(svg).toContain('stroke="#000"');
    expect(svg).toContain('stroke="#f00"');
    expect(svg).toContain('fill="#fff"');
    expect(svg).toContain("</g>");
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

  it("moves multiple paths together while leaving locked layers untouched", () => {
    const document = createDocument();
    document.layers[0].paths.push(
      { id: "path-a", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none" },
      { id: "path-b", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none" }
    );
    const locked = createLayer("locked", "ロック");
    locked.locked = true;
    locked.paths.push({ id: "path-c", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none" });
    document.layers.push(locked);

    const moved = setPathsOffsets(document, [
      { layerId: "layer-1", pathId: "path-a", offsetX: 10, offsetY: 5 },
      { layerId: "layer-1", pathId: "path-b", offsetX: 20, offsetY: 15 },
      { layerId: "locked", pathId: "path-c", offsetX: 30, offsetY: 25 }
    ]);
    expect(moved.layers[0].paths.map((path) => [path.offsetX, path.offsetY]))
      .toEqual([[10, 5], [20, 15]]);
    expect(moved.layers[1].paths[0].offsetX).toBeUndefined();
  });

  it("selects every object whose bounds intersect a marquee, including reverse drags", () => {
    const paths = [
      { layerId: "layer-1", pathId: "inside", x: 10, y: 10, width: 20, height: 20 },
      { layerId: "layer-2", pathId: "overlap", x: 28, y: 18, width: 20, height: 12 },
      { layerId: "layer-1", pathId: "outside", x: 60, y: 60, width: 10, height: 10 },
      { layerId: "layer-1", pathId: "invalid", x: Number.NaN, y: 0, width: 5, height: 5 }
    ];

    expect(getPathsIntersectingBounds(paths, { x: 40, y: 40, width: -40, height: -40 })
      .map((path) => path.pathId)).toEqual(["inside", "overlap"]);
    expect(getPathsIntersectingBounds(paths, { x: 10, y: 10, width: 0, height: 0 })
      .map((path) => path.pathId)).toEqual(["inside"]);
    expect(getPathsIntersectingBounds(paths, { x: 0, y: 0, width: Number.NaN, height: 10 })).toEqual([]);
  });

  it("aligns multiple object bounds horizontally and vertically", () => {
    const document = createDocument();
    document.layers[0].paths.push(
      { id: "left", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none", offsetX: 5, offsetY: 7 },
      { id: "right", d: "M 0 0", stroke: "#000", strokeWidth: 1, fill: "none", offsetX: 40, offsetY: 30 }
    );
    const bounds = [
      { layerId: "layer-1", pathId: "left", x: 5, y: 7, width: 20, height: 10 },
      { layerId: "layer-1", pathId: "right", x: 40, y: 30, width: 10, height: 20 }
    ];
    expect(getPathAlignmentDeltas(bounds, "left").map((item) => item.deltaX)).toEqual([0, -35]);
    expect(getPathAlignmentDeltas(bounds, "center-horizontal").map((item) => item.deltaX))
      .toEqual([12.5, -17.5]);
    expect(getPathAlignmentDeltas(bounds, "top").map((item) => item.deltaY)).toEqual([0, -23]);
    expect(getPathAlignmentDeltas(bounds, "bottom").map((item) => item.deltaY)).toEqual([33, 0]);

    const aligned = alignPaths(document, bounds, "left");
    expect(aligned.layers[0].paths.map((path) => path.offsetX)).toEqual([5, 5]);
    expect(alignPaths(document, bounds.slice(0, 1), "left")).toBe(document);
    expect(alignPaths(document, bounds, "left").layers[0].paths[1].offsetY).toBe(30);
  });

  it("does not change an object when an alignment operation cannot move it", () => {
    const document = createDocument();
    const bounds = [
      { layerId: "layer-1", pathId: "missing-a", x: 0, y: 0, width: 10, height: 10 },
      { layerId: "layer-1", pathId: "missing-b", x: 20, y: 20, width: 10, height: 10 }
    ];
    expect(alignPaths(document, bounds, "center-horizontal")).toBe(document);
  });

});
