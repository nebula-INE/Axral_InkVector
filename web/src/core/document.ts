export interface VectorPath {
  id: string;
  d: string;
  stroke: string;
  strokeWidth: number;
  fill: string;
  offsetX?: number;
  offsetY?: number;
  /** Parent groups, ordered from the outermost group to the immediate parent. */
  parentGroupIds?: string[];
  /** The innermost group; kept for compatibility with documents created before nested groups. */
  groupId?: string;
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
  const path = layer?.paths.find((item) => item.id === pathId);
  if (!layer || layer.locked || !path) return document;

  const safeUpdates: PathUpdates = { ...updates };
  if (updates.strokeWidth !== undefined) {
    if (!Number.isFinite(updates.strokeWidth)) {
      delete safeUpdates.strokeWidth;
    } else {
      safeUpdates.strokeWidth = Math.max(0.1, Math.min(128, updates.strokeWidth));
    }
  }

  return {
    ...document,
    layers: document.layers.map((item) => item.id === layerId
      ? { ...item, paths: item.paths.map((current) => current.id === pathId ? { ...current, ...safeUpdates } : current) }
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



export interface PathReference {
  layerId: string;
  pathId: string;
}

export interface PathGroupTreeNode {
  id: string;
  /** All paths directly or indirectly contained in this group, in document order. */
  pathIds: string[];
  children: PathGroupTreeNode[];
}

function groupIdsFromPath(path: VectorPath | undefined): string[] {
  if (!path) return [];
  const parents = Array.isArray(path.parentGroupIds)
    ? path.parentGroupIds.filter((id) => typeof id === "string" && id.trim().length > 0)
    : [];
  const leaf = typeof path.groupId === "string" && path.groupId.trim().length > 0
    ? path.groupId
    : null;
  if (leaf && parents[parents.length - 1] !== leaf) return [...parents, leaf];
  return parents;
}

/** Builds a nested, deterministic tree of groups for a single layer. */
export function buildPathGroupTree(layer: Pick<VectorLayer, "paths">): PathGroupTreeNode[] {
  const roots: PathGroupTreeNode[] = [];
  for (const path of layer.paths) {
    let siblings = roots;
    for (const groupId of groupIdsFromPath(path)) {
      let node = siblings.find((candidate) => candidate.id === groupId);
      if (!node) {
        node = { id: groupId, pathIds: [], children: [] };
        siblings.push(node);
      }
      if (!node.pathIds.includes(path.id)) node.pathIds.push(path.id);
      siblings = node.children;
    }
  }
  return roots;
}

export function getPathGroupIds(document: VectorDocument, reference: PathReference): string[] {
  const path = document.layers.find((layer) => layer.id === reference.layerId)
    ?.paths.find((item) => item.id === reference.pathId);
  return groupIdsFromPath(path);
}

export function getPathGroupId(document: VectorDocument, reference: PathReference): string | null {
  return getPathGroupIds(document, reference).at(-1) ?? null;
}

export function expandGroupedPathReferences(
  document: VectorDocument,
  references: readonly PathReference[]
): PathReference[] {
  // A path selects its innermost group. Matching the ID anywhere in a candidate's
  // ancestry also includes descendants when the clicked path belongs to a parent group.
  const groupKeys = new Set(references.flatMap((reference) => {
    const groupId = getPathGroupId(document, reference);
    return groupId === null ? [] : [JSON.stringify([reference.layerId, groupId])];
  }));
  const requestedKeys = new Set(references.map((reference) =>
    JSON.stringify([reference.layerId, reference.pathId])
  ));
  const expanded = new Map<string, PathReference>();
  // Return selected references in document order instead of putting the clicked
  // object first. This keeps selection and duplicate operations deterministic.
  for (const layer of document.layers) {
    for (const path of layer.paths) {
      const key = JSON.stringify([layer.id, path.id]);
      const belongsToSelectedGroup = groupIdsFromPath(path).some((groupId) =>
        groupKeys.has(JSON.stringify([layer.id, groupId]))
      );
      if (requestedKeys.has(key) || belongsToSelectedGroup) {
        expanded.set(key, { layerId: layer.id, pathId: path.id });
      }
    }
  }
  for (const reference of references) {
    const key = JSON.stringify([reference.layerId, reference.pathId]);
    if (!expanded.has(key)) expanded.set(key, reference);
  }
  return [...expanded.values()];
}

export function groupPaths(
  document: VectorDocument,
  references: readonly PathReference[],
  groupId: string
): VectorDocument {
  const unique = new Map(references.map((reference) => [
    JSON.stringify([reference.layerId, reference.pathId]), reference
  ]));
  const selected = [...unique.values()];
  const normalizedGroupId = groupId.trim();
  const existingGroupIds = document.layers.flatMap((layer) =>
    layer.paths.flatMap((path) => groupIdsFromPath(path))
  );
  if (selected.length < 2 || !normalizedGroupId || existingGroupIds.includes(normalizedGroupId)) {
    return document;
  }

  const layerIds = new Set(selected.map((reference) => reference.layerId));
  if (layerIds.size !== 1) return document;
  const layerId = selected[0].layerId;
  const layer = document.layers.find((item) => item.id === layerId);
  if (!layer || layer.locked || selected.some((reference) =>
    !layer.paths.some((path) => path.id === reference.pathId)
  )) return document;

  const pathIds = new Set(selected.map((reference) => reference.pathId));
  return {
    ...document,
    layers: document.layers.map((item) => item.id === layerId
      ? { ...item, paths: item.paths.map((path) => {
        if (!pathIds.has(path.id)) return path;
        const ancestry = [normalizedGroupId, ...groupIdsFromPath(path)];
        return {
          ...path,
          parentGroupIds: ancestry.slice(0, -1),
          groupId: ancestry[ancestry.length - 1]
        };
      }) }
      : item)
  };
}

export function ungroupPaths(
  document: VectorDocument,
  references: readonly PathReference[]
): VectorDocument {
  const unique = new Map(references.map((reference) => [
    JSON.stringify([reference.layerId, reference.pathId]), reference
  ]));
  const byLayer = new Map<string, PathReference[]>();
  for (const reference of unique.values()) {
    const layerReferences = byLayer.get(reference.layerId) ?? [];
    layerReferences.push(reference);
    byLayer.set(reference.layerId, layerReferences);
  }

  // Prefer the deepest group shared by the whole selection. This removes only the
  // selected outer group when a selection contains nested child-group members.
  const groupKeys = new Set<string>();
  for (const [layerId, layerReferences] of byLayer) {
    const ancestries = layerReferences.map((reference) => getPathGroupIds(document, reference));
    const first = ancestries[0] ?? [];
    const common = first.filter((groupId, index) =>
      ancestries.every((ancestry) => ancestry[index] === groupId)
    );
    if (common.length > 0) {
      groupKeys.add(JSON.stringify([layerId, common[common.length - 1]]));
      continue;
    }
    // Multiple unrelated selected groups can still be ungrouped together.
    for (const reference of layerReferences) {
      const groupId = getPathGroupId(document, reference);
      if (groupId !== null) groupKeys.add(JSON.stringify([layerId, groupId]));
    }
  }
  if (groupKeys.size === 0) return document;

  let changed = false;
  const layers = document.layers.map((layer) => {
    if (layer.locked) return layer;
    let layerChanged = false;
    const paths = layer.paths.map((path) => {
      const ancestry = groupIdsFromPath(path);
      const remaining = ancestry.filter((groupId) =>
        !groupKeys.has(JSON.stringify([layer.id, groupId]))
      );
      if (remaining.length === ancestry.length) return path;
      const ungrouped = { ...path };
      if (remaining.length > 0) {
        ungrouped.groupId = remaining[remaining.length - 1];
        if (remaining.length > 1) ungrouped.parentGroupIds = remaining.slice(0, -1);
        else delete ungrouped.parentGroupIds;
      } else {
        delete ungrouped.groupId;
        delete ungrouped.parentGroupIds;
      }
      changed = true;
      layerChanged = true;
      return ungrouped;
    });
    return layerChanged ? { ...layer, paths } : layer;
  });
  return changed ? { ...document, layers } : document;
}

export interface PathGroupHierarchyUpdate extends PathReference {
  groupIds: readonly string[];
}

/** Replaces group ancestry on existing paths, used to give duplicated groups independent IDs. */
export function setPathsGroupHierarchy(
  document: VectorDocument,
  updates: readonly PathGroupHierarchyUpdate[]
): VectorDocument {
  if (updates.length === 0) return document;
  const updateMap = new Map(updates.map((update) => [
    JSON.stringify([update.layerId, update.pathId]),
    update.groupIds.filter((id) => typeof id === "string" && id.trim().length > 0)
  ]));
  let changed = false;
  const layers = document.layers.map((layer) => {
    if (layer.locked) return layer;
    let layerChanged = false;
    const paths = layer.paths.map((path) => {
      const groupIds = updateMap.get(JSON.stringify([layer.id, path.id]));
      if (!groupIds) return path;
      const updated = { ...path };
      if (groupIds.length > 0) {
        updated.groupId = groupIds[groupIds.length - 1];
        if (groupIds.length > 1) updated.parentGroupIds = groupIds.slice(0, -1);
        else delete updated.parentGroupIds;
      } else {
        delete updated.groupId;
        delete updated.parentGroupIds;
      }
      changed = true;
      layerChanged = true;
      return updated;
    });
    return layerChanged ? { ...layer, paths } : layer;
  });
  return changed ? { ...document, layers } : document;
}

export interface PathBounds extends PathReference {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RectangleBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function getPathsIntersectingBounds(
  paths: readonly PathBounds[],
  bounds: RectangleBounds
): PathBounds[] {
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return [];
  const left = Math.min(bounds.x, bounds.x + bounds.width);
  const right = Math.max(bounds.x, bounds.x + bounds.width);
  const top = Math.min(bounds.y, bounds.y + bounds.height);
  const bottom = Math.max(bounds.y, bounds.y + bounds.height);
  return paths.filter((path) => {
    if (![path.x, path.y, path.width, path.height].every(Number.isFinite) ||
        path.width < 0 || path.height < 0) return false;
    const pathRight = path.x + path.width;
    const pathBottom = path.y + path.height;
    return path.x <= right && pathRight >= left && path.y <= bottom && pathBottom >= top;
  });
}

export type PathAlignment =
  | "left"
  | "center-horizontal"
  | "right"
  | "top"
  | "center-vertical"
  | "bottom";

export interface PathOffsetUpdate extends PathReference {
  offsetX: number;
  offsetY: number;
}

export interface PathAlignmentDelta extends PathReference {
  deltaX: number;
  deltaY: number;
}

export function setPathsOffsets(
  document: VectorDocument,
  updates: readonly PathOffsetUpdate[]
): VectorDocument {
  if (updates.length === 0) return document;
  const updateMap = new Map(updates.map((item) => [
    `${item.layerId}:${item.pathId}`,
    item
  ]));
  let changed = false;
  const layers = document.layers.map((layer) => {
    if (layer.locked) return layer;
    let layerChanged = false;
    const paths = layer.paths.map((path) => {
      const update = updateMap.get(`${layer.id}:${path.id}`);
      if (!update || !Number.isFinite(update.offsetX) || !Number.isFinite(update.offsetY)) return path;
      if ((path.offsetX ?? 0) === update.offsetX && (path.offsetY ?? 0) === update.offsetY) return path;
      changed = true;
      layerChanged = true;
      return { ...path, offsetX: update.offsetX, offsetY: update.offsetY };
    });
    return layerChanged ? { ...layer, paths } : layer;
  });
  return changed ? { ...document, layers } : document;
}

export function getPathAlignmentDeltas(
  bounds: readonly PathBounds[],
  alignment: PathAlignment
): PathAlignmentDelta[] {
  if (bounds.length < 2 || !bounds.every((item) =>
    [item.x, item.y, item.width, item.height].every(Number.isFinite)
  )) return [];

  const left = Math.min(...bounds.map((item) => item.x));
  const right = Math.max(...bounds.map((item) => item.x + item.width));
  const top = Math.min(...bounds.map((item) => item.y));
  const bottom = Math.max(...bounds.map((item) => item.y + item.height));
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;

  return bounds.map((item) => {
    if (alignment === "left") return { layerId: item.layerId, pathId: item.pathId, deltaX: left - item.x, deltaY: 0 };
    if (alignment === "center-horizontal") {
      return { layerId: item.layerId, pathId: item.pathId, deltaX: centerX - (item.x + item.width / 2), deltaY: 0 };
    }
    if (alignment === "right") return { layerId: item.layerId, pathId: item.pathId, deltaX: right - (item.x + item.width), deltaY: 0 };
    if (alignment === "top") return { layerId: item.layerId, pathId: item.pathId, deltaX: 0, deltaY: top - item.y };
    if (alignment === "center-vertical") {
      return { layerId: item.layerId, pathId: item.pathId, deltaX: 0, deltaY: centerY - (item.y + item.height / 2) };
    }
    return { layerId: item.layerId, pathId: item.pathId, deltaX: 0, deltaY: bottom - (item.y + item.height) };
  });
}

export function alignPaths(
  document: VectorDocument,
  bounds: readonly PathBounds[],
  alignment: PathAlignment
): VectorDocument {
  const deltas = getPathAlignmentDeltas(bounds, alignment);
  if (deltas.length === 0) return document;
  const updates: PathOffsetUpdate[] = [];
  for (const delta of deltas) {
    const layer = document.layers.find((item) => item.id === delta.layerId);
    const path = layer?.paths.find((item) => item.id === delta.pathId);
    if (!layer || layer.locked || !path) continue;
    updates.push({
      layerId: delta.layerId,
      pathId: delta.pathId,
      offsetX: (path.offsetX ?? 0) + delta.deltaX,
      offsetY: (path.offsetY ?? 0) + delta.deltaY
    });
  }
  return setPathsOffsets(document, updates);
}


export interface EditablePathAnchor {
  /** Index of the command segment that owns this anchor. */
  index: number;
  x: number;
  y: number;
}

export type EditablePathHandleRole = "quadratic-control" | "cubic-control1" | "cubic-control2";

export interface EditablePathHandle {
  index: number;
  role: EditablePathHandleRole;
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
}

type EditablePathSegment = {
  command: "M" | "L" | "Q" | "C" | "Z";
  values: number[];
  startX?: number;
  startY?: number;
};

function parseEditablePathSegments(pathData: string): EditablePathSegment[] | null {
  const tokenPattern = /[a-zA-Z]|[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:e[-+]?\d+)?/gi;
  const tokens: string[] = [];
  let previousEnd = 0;
  for (const match of pathData.matchAll(tokenPattern)) {
    const gap = pathData.slice(previousEnd, match.index);
    if (!/^[\s,]*$/.test(gap)) return null;
    tokens.push(match[0]);
    previousEnd = (match.index ?? 0) + match[0].length;
  }
  if (!/^[\s,]*$/.test(pathData.slice(previousEnd)) || tokens.length === 0) return null;

  const segments: EditablePathSegment[] = [];
  let tokenIndex = 0;
  let activeCommand = "";
  let currentX = 0;
  let currentY = 0;
  let subpathX = 0;
  let subpathY = 0;
  let hasMove = false;

  while (tokenIndex < tokens.length) {
    if (/^[a-z]$/i.test(tokens[tokenIndex])) {
      activeCommand = tokens[tokenIndex];
      tokenIndex += 1;
      if (activeCommand.toUpperCase() === "Z") {
        if (!hasMove) return null;
        segments.push({ command: "Z", values: [] });
        currentX = subpathX;
        currentY = subpathY;
        activeCommand = "";
        continue;
      }
    }
    if (!activeCommand) return null;

    const upper = activeCommand.toUpperCase();
    const relative = activeCommand !== upper;
    if (!["M", "L", "H", "V", "Q", "C"].includes(upper)) return null;
    const count = upper === "H" || upper === "V" ? 1
      : upper === "Q" ? 4 : upper === "C" ? 6 : 2;
    if (tokenIndex + count > tokens.length ||
        tokens.slice(tokenIndex, tokenIndex + count).some((token) => /^[a-z]$/i.test(token))) return null;
    const values = tokens.slice(tokenIndex, tokenIndex + count).map(Number);
    if (!values.every(Number.isFinite)) return null;
    tokenIndex += count;

    let segment: EditablePathSegment;
    if (upper === "M" || upper === "L") {
      const x = values[0] + (relative ? currentX : 0);
      const y = values[1] + (relative ? currentY : 0);
      const command = upper === "M" ? "M" : "L";
      segment = { command, values: [x, y], ...(command === "L" ? { startX: currentX, startY: currentY } : {}) };
      if (command === "M") {
        subpathX = x;
        subpathY = y;
        hasMove = true;
      }
      currentX = x;
      currentY = y;
      if (upper === "M") activeCommand = relative ? "l" : "L";
    } else if (upper === "H") {
      const startX = currentX;
      const startY = currentY;
      currentX = values[0] + (relative ? currentX : 0);
      segment = { command: "L", values: [currentX, currentY], startX, startY };
    } else if (upper === "V") {
      const startX = currentX;
      const startY = currentY;
      currentY = values[0] + (relative ? currentY : 0);
      segment = { command: "L", values: [currentX, currentY], startX, startY };
    } else if (upper === "Q") {
      const controlX = values[0] + (relative ? currentX : 0);
      const controlY = values[1] + (relative ? currentY : 0);
      const endX = values[2] + (relative ? currentX : 0);
      const endY = values[3] + (relative ? currentY : 0);
      segment = { command: "Q", values: [controlX, controlY, endX, endY], startX: currentX, startY: currentY };
      currentX = endX;
      currentY = endY;
    } else {
      const control1X = values[0] + (relative ? currentX : 0);
      const control1Y = values[1] + (relative ? currentY : 0);
      const control2X = values[2] + (relative ? currentX : 0);
      const control2Y = values[3] + (relative ? currentY : 0);
      const endX = values[4] + (relative ? currentX : 0);
      const endY = values[5] + (relative ? currentY : 0);
      segment = { command: "C", values: [control1X, control1Y, control2X, control2Y, endX, endY], startX: currentX, startY: currentY };
      currentX = endX;
      currentY = endY;
    }
    segments.push(segment);

    if (tokenIndex < tokens.length && /^[a-z]$/i.test(tokens[tokenIndex])) {
      // The next loop reads an explicit command.
    } else if (tokenIndex < tokens.length && !activeCommand) {
      return null;
    }
  }

  return segments.some((segment) => segment.command === "M") ? segments : null;
}

function serializeEditablePathSegments(segments: readonly EditablePathSegment[]): string {
  const format = (value: number) => Number(value.toFixed(2)).toString();
  return segments.map((segment) => segment.command === "Z"
    ? "Z"
    : segment.command + " " + segment.values.map(format).join(" ")
  ).join(" ");
}

/** Returns editable anchor endpoints for M/L/Q/C paths. Arc and other unsupported commands return null. */
export function getEditablePathAnchors(pathData: string): EditablePathAnchor[] | null {
  const segments = parseEditablePathSegments(pathData);
  if (!segments) return null;
  return segments.flatMap((segment, index) => {
    if (segment.command === "M" || segment.command === "L") {
      return [{ index, x: segment.values[0], y: segment.values[1] }];
    }
    if (segment.command === "Q") {
      return [{ index, x: segment.values[2], y: segment.values[3] }];
    }
    if (segment.command === "C") {
      return [{ index, x: segment.values[4], y: segment.values[5] }];
    }
    return [];
  });
}

/** Moves one anchor while keeping its adjacent incoming Bézier handle attached to it. */
export function movePathAnchor(
  pathData: string,
  anchorIndex: number,
  x: number,
  y: number
): string | null {
  if (!Number.isInteger(anchorIndex) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const segments = parseEditablePathSegments(pathData);
  const segment = segments?.[anchorIndex];
  if (!segments || !segment || segment.command === "Z") return null;

  const anchor = segment.command === "M" || segment.command === "L"
    ? { x: segment.values[0], y: segment.values[1] }
    : segment.command === "Q"
      ? { x: segment.values[2], y: segment.values[3] }
      : { x: segment.values[4], y: segment.values[5] };
  const deltaX = x - anchor.x;
  const deltaY = y - anchor.y;

  if (segment.command === "M" || segment.command === "L") {
    segment.values[0] = x;
    segment.values[1] = y;
    if (segment.command === "M") {
      const next = segments.slice(anchorIndex + 1).find((item) => item.command !== "Z");
      if (next?.command === "Q" || next?.command === "C") {
        next.values[0] += deltaX;
        next.values[1] += deltaY;
      }
    }
  } else if (segment.command === "Q") {
    segment.values[0] += deltaX;
    segment.values[1] += deltaY;
    segment.values[2] = x;
    segment.values[3] = y;
  } else {
    segment.values[2] += deltaX;
    segment.values[3] += deltaY;
    segment.values[4] = x;
    segment.values[5] = y;
  }

  return serializeEditablePathSegments(segments);
}

/** Returns Bézier control points for paths supported by the Reshape tool. */
export function getEditablePathHandles(pathData: string): EditablePathHandle[] | null {
  const segments = parseEditablePathSegments(pathData);
  if (!segments) return null;
  return segments.flatMap<EditablePathHandle>((segment, index) => {
    if (segment.command === "Q") {
      return [{
        index,
        role: "quadratic-control" as const,
        x: segment.values[0],
        y: segment.values[1],
        anchorX: segment.startX ?? 0,
        anchorY: segment.startY ?? 0
      }];
    }
    if (segment.command === "C") {
      return [
        {
          index,
          role: "cubic-control1" as const,
          x: segment.values[0],
          y: segment.values[1],
          anchorX: segment.startX ?? 0,
          anchorY: segment.startY ?? 0
        },
        {
          index,
          role: "cubic-control2" as const,
          x: segment.values[2],
          y: segment.values[3],
          anchorX: segment.values[4],
          anchorY: segment.values[5]
        }
      ];
    }
    return [];
  });
}

/** Moves one Bézier control point without moving its anchor endpoints. */
export function movePathHandle(
  pathData: string,
  segmentIndex: number,
  role: EditablePathHandleRole,
  x: number,
  y: number
): string | null {
  if (!Number.isInteger(segmentIndex) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const segments = parseEditablePathSegments(pathData);
  const segment = segments?.[segmentIndex];
  if (!segments || !segment) return null;
  if (role === "quadratic-control" && segment.command === "Q") {
    segment.values[0] = x;
    segment.values[1] = y;
  } else if (role === "cubic-control1" && segment.command === "C") {
    segment.values[0] = x;
    segment.values[1] = y;
  } else if (role === "cubic-control2" && segment.command === "C") {
    segment.values[2] = x;
    segment.values[3] = y;
  } else {
    return null;
  }
  return serializeEditablePathSegments(segments);
}


export interface InsertedPathAnchor {
  d: string;
  index: number;
  x: number;
  y: number;
}

function mixPoint(
  first: { x: number; y: number },
  second: { x: number; y: number },
  amount: number
): { x: number; y: number } {
  return {
    x: first.x + (second.x - first.x) * amount,
    y: first.y + (second.y - first.y) * amount
  };
}

/** Splits the nearest supported segment at the closest point within maxDistance. */
export function insertPathAnchorAtPoint(
  pathData: string,
  x: number,
  y: number,
  maxDistance = 16
): InsertedPathAnchor | null {
  if (![x, y, maxDistance].every(Number.isFinite) || maxDistance < 0) return null;
  const segments = parseEditablePathSegments(pathData);
  if (!segments) return null;

  let best: { index: number; t: number; distance: number } | null = null;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (segment.command !== "L" && segment.command !== "Q" && segment.command !== "C") continue;
    const start = { x: segment.startX ?? 0, y: segment.startY ?? 0 };
    const end = segment.command === "L"
      ? { x: segment.values[0], y: segment.values[1] }
      : segment.command === "Q"
        ? { x: segment.values[2], y: segment.values[3] }
        : { x: segment.values[4], y: segment.values[5] };

    for (let step = 1; step < 32; step += 1) {
      const t = step / 32;
      let point: { x: number; y: number };
      if (segment.command === "L") {
        point = mixPoint(start, end, t);
      } else if (segment.command === "Q") {
        const control = { x: segment.values[0], y: segment.values[1] };
        point = mixPoint(mixPoint(start, control, t), mixPoint(control, end, t), t);
      } else {
        const control1 = { x: segment.values[0], y: segment.values[1] };
        const control2 = { x: segment.values[2], y: segment.values[3] };
        const a = mixPoint(start, control1, t);
        const b = mixPoint(control1, control2, t);
        const c = mixPoint(control2, end, t);
        point = mixPoint(mixPoint(a, b, t), mixPoint(b, c, t), t);
      }
      const distance = Math.hypot(point.x - x, point.y - y);
      if (!best || distance < best.distance) best = { index, t, distance };
    }
  }
  if (!best || best.distance > maxDistance) return null;

  const segment = segments[best.index];
  const start = { x: segment.startX ?? 0, y: segment.startY ?? 0 };
  if (segment.command === "L") {
    const end = { x: segment.values[0], y: segment.values[1] };
    const midpoint = mixPoint(start, end, best.t);
    segments.splice(best.index, 1,
      { command: "L", values: [midpoint.x, midpoint.y], startX: start.x, startY: start.y },
      { command: "L", values: [end.x, end.y], startX: midpoint.x, startY: midpoint.y }
    );
    return { d: serializeEditablePathSegments(segments), index: best.index + 1, x: midpoint.x, y: midpoint.y };
  }

  if (segment.command === "Q") {
    const control = { x: segment.values[0], y: segment.values[1] };
    const end = { x: segment.values[2], y: segment.values[3] };
    const firstControl = mixPoint(start, control, best.t);
    const secondControl = mixPoint(control, end, best.t);
    const midpoint = mixPoint(firstControl, secondControl, best.t);
    segments.splice(best.index, 1,
      { command: "Q", values: [firstControl.x, firstControl.y, midpoint.x, midpoint.y], startX: start.x, startY: start.y },
      { command: "Q", values: [secondControl.x, secondControl.y, end.x, end.y], startX: midpoint.x, startY: midpoint.y }
    );
    return { d: serializeEditablePathSegments(segments), index: best.index + 1, x: midpoint.x, y: midpoint.y };
  }

  const control1 = { x: segment.values[0], y: segment.values[1] };
  const control2 = { x: segment.values[2], y: segment.values[3] };
  const end = { x: segment.values[4], y: segment.values[5] };
  const a = mixPoint(start, control1, best.t);
  const b = mixPoint(control1, control2, best.t);
  const c = mixPoint(control2, end, best.t);
  const d = mixPoint(a, b, best.t);
  const e = mixPoint(b, c, best.t);
  const midpoint = mixPoint(d, e, best.t);
  segments.splice(best.index, 1,
    { command: "C", values: [a.x, a.y, d.x, d.y, midpoint.x, midpoint.y], startX: start.x, startY: start.y },
    { command: "C", values: [e.x, e.y, c.x, c.y, end.x, end.y], startX: midpoint.x, startY: midpoint.y }
  );
  return { d: serializeEditablePathSegments(segments), index: best.index + 1, x: midpoint.x, y: midpoint.y };
}

/** Removes a non-initial anchor by removing its incoming segment. */
export function removePathAnchor(pathData: string, anchorIndex: number): string | null {
  if (!Number.isInteger(anchorIndex) || anchorIndex <= 0) return null;
  const segments = parseEditablePathSegments(pathData);
  const segment = segments?.[anchorIndex];
  if (!segments || !segment || segment.command === "M" || segment.command === "Z") return null;
  segments.splice(anchorIndex, 1);
  if (!segments.some((item) => item.command === "L" || item.command === "Q" || item.command === "C")) return null;
  return serializeEditablePathSegments(segments);
}

export function pathDataFromPoints(points: ReadonlyArray<{ x: number; y: number }>): string {
  if (points.length === 0) return "";

  const format = (value: number) => value.toFixed(2);
  const first = points[0];
  let data = `M ${format(first.x)} ${format(first.y)}`;
  if (points.length === 1) return data;

  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    const midpointX = (current.x + next.x) / 2;
    const midpointY = (current.y + next.y) / 2;
    data += ` Q ${format(current.x)} ${format(current.y)} ${format(midpointX)} ${format(midpointY)}`;
  }

  const last = points[points.length - 1];
  data += ` L ${format(last.x)} ${format(last.y)}`;
  return data;
}


export type ShapeTool = "rectangle" | "ellipse" | "line";

export function pathDataForShape(
  shape: ShapeTool,
  start: { x: number; y: number },
  end: { x: number; y: number }
): string {
  if (![start.x, start.y, end.x, end.y].every(Number.isFinite)) return "";
  const format = (value: number) => value.toFixed(2);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (shape === "line") {
    if (Math.hypot(dx, dy) < 0.01) return "";
    return `M ${format(start.x)} ${format(start.y)} L ${format(end.x)} ${format(end.y)}`;
  }
  if (Math.abs(dx) < 0.01 || Math.abs(dy) < 0.01) return "";
  const left = Math.min(start.x, end.x);
  const right = Math.max(start.x, end.x);
  const top = Math.min(start.y, end.y);
  const bottom = Math.max(start.y, end.y);
  if (shape === "rectangle") {
    return `M ${format(left)} ${format(top)} H ${format(right)} V ${format(bottom)} H ${format(left)} Z`;
  }
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  const radiusX = (right - left) / 2;
  const radiusY = (bottom - top) / 2;
  return `M ${format(centerX - radiusX)} ${format(centerY)} A ${format(radiusX)} ${format(radiusY)} 0 1 0 ${format(centerX + radiusX)} ${format(centerY)} A ${format(radiusX)} ${format(radiusY)} 0 1 0 ${format(centerX - radiusX)} ${format(centerY)} Z`;
}

export function serializeSvg(document: VectorDocument): string {
  const layers = document.layers.filter((layer) => layer.visible);
  const markup = layers.flatMap((layer) => {
    const output: string[] = [];
    const openGroups: string[] = [];
    const renderPath = (path: VectorPath) =>
      `<path d="${escapeAttribute(path.d)}" stroke="${escapeAttribute(path.stroke)}" stroke-width="${path.strokeWidth}" fill="${escapeAttribute(path.fill)}" opacity="${layer.opacity}"${(path.offsetX ?? 0) !== 0 || (path.offsetY ?? 0) !== 0 ? ` transform="translate(${path.offsetX ?? 0} ${path.offsetY ?? 0})"` : ""}/>`;

    for (const path of layer.paths) {
      const nextGroups = groupIdsFromPath(path);
      let common = 0;
      while (common < openGroups.length && common < nextGroups.length &&
          openGroups[common] === nextGroups[common]) common += 1;
      while (openGroups.length > common) {
        openGroups.pop();
        output.push("</g>");
      }
      for (let index = common; index < nextGroups.length; index += 1) {
        const groupId = nextGroups[index];
        output.push(`<g data-inkvector-group="${escapeAttribute(groupId)}">`);
        openGroups.push(groupId);
      }
      output.push(renderPath(path));
    }
    while (openGroups.length > 0) {
      openGroups.pop();
      output.push("</g>");
    }
    return output;
  }).join("\n  ");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkvector="https://axral.com/inkvector" width="${document.width}" height="${document.height}" viewBox="0 0 ${document.width} ${document.height}" inkvector:version="${document.version}">`,
    `  ${markup}`,
    "</svg>"
  ].join("\n");
}

function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
