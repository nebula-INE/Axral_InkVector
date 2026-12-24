import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent, type ReactNode, type WheelEvent } from "react";
import {
  addLayer,
  buildPathGroupTree,
  createDocument,
  createLayer,
  alignPaths,
  duplicatePath,
  expandGroupedPathReferences,
  getPathGroupId,
  getPathGroupIds,
  groupPaths,
  ungroupPaths,
  getPathAlignmentDeltas,
  getPathsIntersectingBounds,
  getEditablePathAnchors,
  getEditablePathHandles,
  insertPathAnchorAtPoint,
  removePathAnchor,
  movePathAnchor,
  movePathHandle,
  type EditablePathHandleRole,
  moveLayer,
  pathDataFromPoints,
  pathDataForShape,
  removeLayer,
  removePath,
  serializeSvg,
  setPathsOffsets,
  setPathsGroupHierarchy,
  updateLayer,
  updatePath,
  type VectorDocument,
  type PathAlignment,
  type PathBounds,
  type PathGroupTreeNode
} from "./core/document";
import {
  commitDocumentHistory,
  createDocumentHistory,
  recordGestureHistory,
  redoDocumentHistory,
  undoDocumentHistory
} from "./core/history";
import { clampCanvasZoom, zoomViewportAt, type CanvasViewport } from "./core/viewport";

type Tool = "pen" | "select" | "node" | "hand" | "rectangle" | "ellipse" | "line";
type SelectionBounds = { x: number; y: number; width: number; height: number };
type SelectedObject = PathBounds;
type DragState = {
  startPoint: { x: number; y: number };
  objects: Array<{
    layerId: string;
    pathId: string;
    startOffsetX: number;
    startOffsetY: number;
    bounds: SelectionBounds;
  }>;
};
type MarqueeDragState = {
  startPoint: { x: number; y: number };
  additive: boolean;
  baseSelection: SelectedObject[];
};
type NodeDragState =
  | { layerId: string; pathId: string; nodeIndex: number; mode: "anchor" }
  | { layerId: string; pathId: string; nodeIndex: number; mode: "handle"; handleRole: EditablePathHandleRole };

function isHexColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

export default function App() {
  const [history, setHistory] = useState(() => createDocumentHistory(createDocument()));
  const document: VectorDocument = history.present;
  const [activeLayerId, setActiveLayerId] = useState("layer-1");
  const [tool, setTool] = useState<Tool>("pen");
  const [stroke, setStroke] = useState("#20242d");
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [selectedPathId, setSelectedPathId] = useState<string | null>(null);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [selectedObjects, setSelectedObjects] = useState<SelectedObject[]>([]);
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(() => new Set());
  const [selectionBounds, setSelectionBounds] = useState<SelectionBounds | null>(null);
  const [marqueeBounds, setMarqueeBounds] = useState<SelectionBounds | null>(null);
  const [viewport, setViewport] = useState<CanvasViewport>({ zoom: 1, panX: 0, panY: 0 });
  const svgRef = useRef<SVGSVGElement>(null);
  const samples = useRef<Array<{ x: number; y: number }>>([]);
  const drawing = useRef(false);
  const activePathRef = useRef<string | null>(null);
  const drawingStartPoint = useRef<{ x: number; y: number } | null>(null);
  const drawingKind = useRef<"pen" | "rectangle" | "ellipse" | "line" | null>(null);
  const gestureStart = useRef<VectorDocument | null>(null);
  const dragging = useRef<DragState | null>(null);
  const nodeDragging = useRef<NodeDragState | null>(null);
  const [activeNodeIndex, setActiveNodeIndex] = useState<number | null>(null);
  const marquee = useRef<MarqueeDragState | null>(null);
  const panDrag = useRef<{ startX: number; startY: number; startPanX: number; startPanY: number } | null>(null);
  const activeLayer = document.layers.find((layer) => layer.id === activeLayerId) ?? document.layers[0];
  const activeGroupTree = buildPathGroupTree(activeLayer);
  const groupLabels = new Map<string, string>();
  function assignGroupLabels(nodes: PathGroupTreeNode[]) {
    for (const node of nodes) {
      groupLabels.set(node.id, `グループ ${groupLabels.size + 1}`);
      assignGroupLabels(node.children);
    }
  }
  assignGroupLabels(activeGroupTree);
  const selectedLayer = document.layers.find((layer) => layer.id === selectedLayerId);
  const selectedPath = selectedLayer?.paths.find((path) => path.id === selectedPathId);
  const selectedStrokeColor = selectedPath && isHexColor(selectedPath.stroke) ? selectedPath.stroke : "#20242d";
  const selectedFillColor = selectedPath && isHexColor(selectedPath.fill) ? selectedPath.fill : "#ffffff";

  function boundsForSelection(items: readonly SelectedObject[]): SelectionBounds | null {
    if (items.length === 0) return null;
    const left = Math.min(...items.map((item) => item.x));
    const top = Math.min(...items.map((item) => item.y));
    const right = Math.max(...items.map((item) => item.x + item.width));
    const bottom = Math.max(...items.map((item) => item.y + item.height));
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  function expandSelection(items: SelectedObject[]): SelectedObject[] {
    if (items.length === 0) return [];
    const references = expandGroupedPathReferences(document, items);
    const known = new Map(items.map((item) => [
      `${item.layerId}:${item.pathId}`, item
    ]));
    const elements = Array.from(svgRef.current?.querySelectorAll<SVGPathElement>("path[data-path-id]") ?? []);
    return references.flatMap((reference) => {
      const key = `${reference.layerId}:${reference.pathId}`;
      const existing = known.get(key);
      if (existing) return [existing];
      const layer = document.layers.find((candidate) => candidate.id === reference.layerId);
      const path = layer?.paths.find((candidate) => candidate.id === reference.pathId);
      const element = elements.find((candidate) =>
        candidate.dataset.layerId === reference.layerId && candidate.dataset.pathId === reference.pathId
      );
      if (!layer || !path || !element) return [];
      const box = element.getBBox();
      return [{
        layerId: reference.layerId,
        pathId: reference.pathId,
        x: box.x + (path.offsetX ?? 0),
        y: box.y + (path.offsetY ?? 0),
        width: box.width,
        height: box.height
      }];
    });
  }

  function applySelection(items: SelectedObject[]) {
    const normalized = expandSelection(items);
    setSelectedObjects(normalized);
    const primary = normalized[normalized.length - 1];
    setSelectedPathId(primary?.pathId ?? null);
    setSelectedLayerId(primary?.layerId ?? null);
    setSelectionBounds(boundsForSelection(normalized));
  }

  function clearSelection() {
    applySelection([]);
  }

  function toggleGroupCollapsed(groupId: string) {
    setCollapsedGroupIds((current) => {
      const next = new Set(current);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function selectGroupNode(node: PathGroupTreeNode) {
    if (!activeLayer.visible) return;
    const elements = Array.from(
      svgRef.current?.querySelectorAll<SVGPathElement>("path[data-path-id]") ?? []
    );
    const selection = activeLayer.paths.filter((path) => node.pathIds.includes(path.id)).flatMap((path) => {
      const element = elements.find((candidate) =>
        candidate.dataset.layerId === activeLayer.id && candidate.dataset.pathId === path.id
      );
      if (!element) return [];
      try {
        const bounds = element.getBBox();
        return [{
          layerId: activeLayer.id,
          pathId: path.id,
          x: bounds.x + (path.offsetX ?? 0),
          y: bounds.y + (path.offsetY ?? 0),
          width: bounds.width,
          height: bounds.height
        }];
      } catch {
        return [];
      }
    });
    if (selection.length === 0) return;
    setTool("select");
    applySelection(selection);
  }

  function renderGroupTree(nodes: PathGroupTreeNode[], depth = 0): ReactNode {
    return nodes.map((node) => {
      const collapsed = collapsedGroupIds.has(node.id);
      const selectedCount = node.pathIds.filter((pathId) =>
        selectedObjects.some((item) => item.layerId === activeLayer.id && item.pathId === pathId)
      ).length;
      const selected = node.pathIds.length > 0 && selectedCount === node.pathIds.length;
      return (
        <div className="group-tree-node" key={node.id}>
          <div className="group-tree-row" style={{ paddingLeft: `${depth * 12}px` }}>
            <button type="button" className="group-tree-toggle"
              disabled={node.children.length === 0}
              aria-label={collapsed ? "グループを展開" : "グループを折りたたむ"}
              aria-expanded={node.children.length === 0 ? undefined : !collapsed}
              onClick={() => toggleGroupCollapsed(node.id)}>
              {node.children.length === 0 ? "·" : collapsed ? "▸" : "▾"}
            </button>
            <button type="button"
              className={selected ? "group-tree-select selected" : "group-tree-select"}
              disabled={!activeLayer.visible}
              onClick={() => selectGroupNode(node)}
              title={`このグループと子グループの ${node.pathIds.length} 個のオブジェクトを選択`}>
              <span className="group-tree-icon">▱</span>
              <span>{groupLabels.get(node.id) ?? "グループ"}</span>
              <small>{node.pathIds.length}</small>
            </button>
          </div>
          {!collapsed && node.children.length > 0 && (
            <div className="group-tree-children">{renderGroupTree(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });
  }

  function duplicateSelection() {
    const copies = selectedObjects.flatMap((item) => {
      const layer = document.layers.find((candidate) => candidate.id === item.layerId);
      return layer && !layer.locked ? [{ ...item, newPathId: crypto.randomUUID() }] : [];
    });
    if (copies.length === 0) return;

    const duplicatedGroupIds = new Map<string, string>();
    for (const copy of copies) {
      for (const groupId of getPathGroupIds(document, copy)) {
        const key = JSON.stringify([copy.layerId, groupId]);
        if (!duplicatedGroupIds.has(key)) duplicatedGroupIds.set(key, crypto.randomUUID());
      }
    }

    commitDocument((current) => {
      const duplicated = copies.reduce(
        (updated, copy) => duplicatePath(updated, copy.layerId, copy.pathId, copy.newPathId), current
      );
      return setPathsGroupHierarchy(duplicated, copies.map((copy) => ({
        layerId: copy.layerId,
        pathId: copy.newPathId,
        groupIds: getPathGroupIds(document, copy).map((groupId) =>
          duplicatedGroupIds.get(JSON.stringify([copy.layerId, groupId])) ?? groupId
        )
      })));
    });
    applySelection(copies.map((copy) => ({
      layerId: copy.layerId, pathId: copy.newPathId,
      x: copy.x + 12, y: copy.y + 12, width: copy.width, height: copy.height
    })));
  }

  function deleteActiveNode() {
    if (tool !== "node" || activeNodeIndex === null || !selectedPath || !selectedLayer || selectedLayer.locked) return;
    const updated = removePathAnchor(selectedPath.d, activeNodeIndex);
    if (updated === null) return;
    commitDocument((current) => updatePath(current, selectedLayer.id, selectedPath.id, { d: updated }));
    setActiveNodeIndex(null);
  }

  function deleteSelection() {
    if (selectedObjects.length === 0) return;
    commitDocument((current) => selectedObjects.reduce(
      (next, item) => removePath(next, item.layerId, item.pathId), current
    ));
    clearSelection();
  }

  function canGroupSelection(): boolean {
    if (selectedObjects.length < 2) return false;
    const layerIds = new Set(selectedObjects.map((item) => item.layerId));
    if (layerIds.size !== 1) return false;
    const layer = document.layers.find((candidate) => candidate.id === selectedObjects[0].layerId);
    return Boolean(layer && !layer.locked && selectedObjects.every((item) =>
      layer.paths.some((path) => path.id === item.pathId)
    ));
  }

  function hasGroupedSelection(): boolean {
    return selectedObjects.some((item) => {
      const layer = document.layers.find((candidate) => candidate.id === item.layerId);
      return Boolean(layer && !layer.locked && getPathGroupId(document, item) !== null);
    });
  }

  function groupSelection() {
    if (!canGroupSelection()) return;
    const groupId = crypto.randomUUID();
    commitDocument((current) => groupPaths(current, selectedObjects, groupId));
    applySelection(selectedObjects);
  }

  function ungroupSelection() {
    if (!hasGroupedSelection()) return;
    commitDocument((current) => ungroupPaths(current, selectedObjects));
    applySelection(selectedObjects);
  }

  function alignSelection(alignment: PathAlignment) {
    if (selectedObjects.length < 2) return;
    const deltas = getPathAlignmentDeltas(selectedObjects, alignment);
    commitDocument((current) => alignPaths(current, selectedObjects, alignment));
    const deltaMap = new Map(deltas.map((item) => [`${item.layerId}:${item.pathId}`, item]));
    applySelection(selectedObjects.map((item) => {
      const delta = deltaMap.get(`${item.layerId}:${item.pathId}`);
      const layer = document.layers.find((candidate) => candidate.id === item.layerId);
      return !delta || layer?.locked ? item : { ...item, x: item.x + delta.deltaX, y: item.y + delta.deltaY };
    }));
  }

  function translateSelection(deltaX: number, deltaY: number) {
    if (selectedObjects.length === 0) return;
    commitDocument((current) => setPathsOffsets(current, selectedObjects.flatMap((item) => {
      const layer = current.layers.find((candidate) => candidate.id === item.layerId);
      const path = layer?.paths.find((candidate) => candidate.id === item.pathId);
      return layer && path && !layer.locked ? [{
        layerId: item.layerId, pathId: item.pathId,
        offsetX: (path.offsetX ?? 0) + deltaX, offsetY: (path.offsetY ?? 0) + deltaY
      }] : [];
    })));
    applySelection(selectedObjects.map((item) => {
      const layer = document.layers.find((candidate) => candidate.id === item.layerId);
      return layer?.locked ? item : { ...item, x: item.x + deltaX, y: item.y + deltaY };
    }));
  }

  function commitDocument(updater: (current: VectorDocument) => VectorDocument) {
    setHistory((current) => commitDocumentHistory(current, updater(current.present)));
  }

  function updateDocumentTransient(updater: (current: VectorDocument) => VectorDocument) {
    setHistory((current) => ({ ...current, present: updater(current.present) }));
  }

  function finishGesture() {
    const before = gestureStart.current;
    if (before) setHistory((current) => recordGestureHistory(current, before));
    gestureStart.current = null;
  }

  function changeSelectedPath(updates: Parameters<typeof updatePath>[3]) {
    if (!selectedPathId || !selectedLayerId || !selectedLayer || selectedLayer.locked) return;
    commitDocument((current) => updatePath(current, selectedLayerId, selectedPathId, updates));
  }

  function pointFromEvent(event: PointerEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const screenPoint = event.currentTarget.createSVGPoint();
    screenPoint.x = event.clientX;
    screenPoint.y = event.clientY;
    const point = screenPoint.matrixTransform(matrix.inverse());
    return {
      x: Math.max(0, Math.min(document.width, point.x)),
      y: Math.max(0, Math.min(document.height, point.y))
    };
  }

  function zoomBy(factor: number) {
    const svg = svgRef.current;
    if (!svg) return;
    const bounds = svg.getBoundingClientRect();
    const anchor = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
    setViewport((current) => zoomViewportAt(
      current, clampCanvasZoom(current.zoom * factor, current.zoom), anchor,
      { x: bounds.left, y: bounds.top }
    ));
  }

  function resetViewport() {
    setViewport({ zoom: 1, panX: 0, panY: 0 });
  }

  function onCanvasWheel(event: WheelEvent<HTMLDivElement>) {
    event.preventDefault();
    const svg = svgRef.current;
    if (!svg) return;
    const bounds = svg.getBoundingClientRect();
    const nextZoom = clampCanvasZoom(viewport.zoom * Math.exp(-event.deltaY * 0.0015), viewport.zoom);
    setViewport((current) => zoomViewportAt(
      current, nextZoom, { x: event.clientX, y: event.clientY },
      { x: bounds.left, y: bounds.top }
    ));
  }

  function onPointerDown(event: PointerEvent<SVGSVGElement>) {
    if (tool === "hand") {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      panDrag.current = {
        startX: event.clientX, startY: event.clientY,
        startPanX: viewport.panX, startPanY: viewport.panY
      };
      return;
    }


    if (tool === "node") {
      const target = event.target as SVGElement;
      const handle = target.closest<SVGCircleElement>("circle[data-node-index][data-path-id][data-layer-id]");
      if (handle) {
        const layerId = handle.dataset.layerId;
        const pathId = handle.dataset.pathId;
        const nodeIndex = Number(handle.dataset.nodeIndex);
        const handleRole = handle.dataset.handleRole as EditablePathHandleRole | undefined;
        const layer = document.layers.find((item) => item.id === layerId);
        const path = layer?.paths.find((item) => item.id === pathId);
        if (!layerId || !pathId || !layer || layer.locked || !path || !Number.isInteger(nodeIndex)) return;
        nodeDragging.current = handleRole
          ? { layerId, pathId, nodeIndex, mode: "handle", handleRole }
          : { layerId, pathId, nodeIndex, mode: "anchor" };
        gestureStart.current = document;
        setActiveNodeIndex(nodeIndex);
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }

      const pathElement = target.closest("path[data-path-id]") as SVGPathElement | null;
      const pathId = pathElement?.dataset.pathId;
      const layerId = pathElement?.dataset.layerId;
      const layer = document.layers.find((item) => item.id === layerId);
      const path = layer?.paths.find((item) => item.id === pathId);
      if (!pathElement || !path || !layer || !pathId || !layerId) {
        setSelectedPathId(null);
        setSelectedLayerId(null);
        setSelectedObjects([]);
        setSelectionBounds(null);
        setActiveNodeIndex(null);
        return;
      }
      const box = pathElement.getBBox();
      const selected = {
        layerId, pathId,
        x: box.x + (path.offsetX ?? 0),
        y: box.y + (path.offsetY ?? 0),
        width: box.width,
        height: box.height
      };
      setActiveLayerId(layerId);
      setSelectedLayerId(layerId);
      setSelectedPathId(pathId);
      setSelectedObjects([selected]);
      setSelectionBounds(boundsForSelection([selected]));
      setActiveNodeIndex(null);
      return;
    }

    if (tool === "select") {
      const target = event.target as SVGElement;
      const pathElement = target.closest("path[data-path-id]") as SVGPathElement | null;
      const pathId = pathElement?.dataset.pathId;
      const layerId = pathElement?.dataset.layerId;
      const layer = document.layers.find((item) => item.id === layerId);
      const path = layer?.paths.find((item) => item.id === pathId);
      if (!pathElement || !path || !layer || !pathId || !layerId) {
        dragging.current = null;
        const startPoint = pointFromEvent(event);
        const additive = event.shiftKey || event.metaKey || event.ctrlKey;
        marquee.current = {
          startPoint,
          additive,
          baseSelection: additive ? selectedObjects : []
        };
        setMarqueeBounds({ x: startPoint.x, y: startPoint.y, width: 0, height: 0 });
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
      const box = pathElement.getBBox();
      const offsetX = path.offsetX ?? 0;
      const offsetY = path.offsetY ?? 0;
      const hit: SelectedObject = {
        layerId, pathId, x: box.x + offsetX, y: box.y + offsetY,
        width: box.width, height: box.height
      };
      const groupReferences = expandGroupedPathReferences(document, [{ layerId, pathId }]);
      const groupKeys = new Set(groupReferences.map((item) => `${item.layerId}:${item.pathId}`));
      const groupHits = expandSelection([hit]);
      const alreadySelected = selectedObjects.some((item) => groupKeys.has(`${item.layerId}:${item.pathId}`));
      const additive = event.shiftKey || event.metaKey || event.ctrlKey;
      const deselecting = additive && alreadySelected;
      const nextSelection = additive
        ? alreadySelected
          ? selectedObjects.filter((item) => !groupKeys.has(`${item.layerId}:${item.pathId}`))
          : [...selectedObjects, ...groupHits]
        : alreadySelected ? selectedObjects : groupHits;
      applySelection(nextSelection);
      setActiveLayerId(layerId);
      dragging.current = null;
      if (!deselecting && !layer.locked && nextSelection.length > 0) {
        const movable = nextSelection.flatMap((item) => {
          const owner = document.layers.find((candidate) => candidate.id === item.layerId);
          const selected = owner?.paths.find((candidate) => candidate.id === item.pathId);
          return owner && selected && !owner.locked ? [{
            layerId: item.layerId, pathId: item.pathId,
            startOffsetX: selected.offsetX ?? 0, startOffsetY: selected.offsetY ?? 0,
            bounds: { x: item.x, y: item.y, width: item.width, height: item.height }
          }] : [];
        });
        if (movable.length > 0) {
          event.currentTarget.setPointerCapture(event.pointerId);
          gestureStart.current = document;
          dragging.current = { startPoint: pointFromEvent(event), objects: movable };
        }
      }
      return;
    }

    if (activeLayer.locked || !activeLayer.visible) return;
    const drawingTool = tool as "pen" | "rectangle" | "ellipse" | "line";
    clearSelection();
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    gestureStart.current = document;
    drawingKind.current = drawingTool;
    const point = pointFromEvent(event);
    drawingStartPoint.current = point;
    samples.current = drawingTool === "pen" ? [point] : [];
    const id = crypto.randomUUID();
    activePathRef.current = id;
    const d = drawingTool === "pen" ? pathDataFromPoints([point]) : pathDataForShape(drawingTool, point, point);
    updateDocumentTransient((current) => ({
      ...current,
      layers: current.layers.map((layer) => layer.id === activeLayer.id ? {
        ...layer,
        paths: [...layer.paths, { id, d, stroke, strokeWidth, fill: "none" }]
      } : layer)
    }));
  }

  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    const pan = panDrag.current;
    if (pan && tool === "hand") {
      setViewport((current) => ({
        ...current,
        panX: pan.startPanX + event.clientX - pan.startX,
        panY: pan.startPanY + event.clientY - pan.startY
      }));
      return;
    }

    const selectionDrag = marquee.current;
    if (selectionDrag && tool === "select") {
      const point = pointFromEvent(event);
      setMarqueeBounds({
        x: Math.min(selectionDrag.startPoint.x, point.x),
        y: Math.min(selectionDrag.startPoint.y, point.y),
        width: Math.abs(point.x - selectionDrag.startPoint.x),
        height: Math.abs(point.y - selectionDrag.startPoint.y)
      });
      return;
    }


    const nodeDrag = nodeDragging.current;
    if (nodeDrag) {
      const point = pointFromEvent(event);
      const layer = document.layers.find((item) => item.id === nodeDrag.layerId);
      const path = layer?.paths.find((item) => item.id === nodeDrag.pathId);
      if (!layer || !path || layer.locked) return;
      const localX = point.x - (path.offsetX ?? 0);
      const localY = point.y - (path.offsetY ?? 0);
      const updatedPathData = nodeDrag.mode === "anchor"
        ? movePathAnchor(path.d, nodeDrag.nodeIndex, localX, localY)
        : movePathHandle(path.d, nodeDrag.nodeIndex, nodeDrag.handleRole, localX, localY);
      if (updatedPathData !== null) {
        updateDocumentTransient((current) => updatePath(
          current, nodeDrag.layerId, nodeDrag.pathId, { d: updatedPathData }
        ));
      }
      return;
    }

    const pathId = activePathRef.current;
    if (drawing.current && pathId && drawingKind.current) {
      const nextPoint = pointFromEvent(event);
      let d: string;
      if (drawingKind.current === "pen") {
        const previousPoint = samples.current[samples.current.length - 1];
        const distance = previousPoint
          ? Math.hypot(nextPoint.x - previousPoint.x, nextPoint.y - previousPoint.y)
          : Number.POSITIVE_INFINITY;
        if (distance < 0.65) return;
        samples.current = [...samples.current, nextPoint];
        d = pathDataFromPoints(samples.current);
      } else {
        const startPoint = drawingStartPoint.current;
        if (!startPoint) return;
        d = pathDataForShape(drawingKind.current, startPoint, nextPoint);
      }
      updateDocumentTransient((current) => ({
        ...current,
        layers: current.layers.map((layer) => layer.id === activeLayer.id ? {
          ...layer, paths: layer.paths.map((path) => path.id === pathId ? { ...path, d } : path)
        } : layer)
      }));
      return;
    }

    const drag = dragging.current;
    if (!drag || tool !== "select") return;
    const point = pointFromEvent(event);
    const deltaX = point.x - drag.startPoint.x;
    const deltaY = point.y - drag.startPoint.y;
    updateDocumentTransient((current) => setPathsOffsets(current, drag.objects.map((item) => ({
      layerId: item.layerId, pathId: item.pathId,
      offsetX: item.startOffsetX + deltaX, offsetY: item.startOffsetY + deltaY
    }))));
    const moved = new Map(drag.objects.map((item) => [`${item.layerId}:${item.pathId}`, item]));
    applySelection(selectedObjects.map((item) => moved.has(`${item.layerId}:${item.pathId}`)
      ? { ...item, x: item.x + deltaX, y: item.y + deltaY } : item));
  }

  function onPointerUp(event: PointerEvent<SVGSVGElement>) {
    panDrag.current = null;
    const selectionDrag = marquee.current;
    if (selectionDrag) {
      const endPoint = pointFromEvent(event);
      const width = Math.abs(endPoint.x - selectionDrag.startPoint.x);
      const height = Math.abs(endPoint.y - selectionDrag.startPoint.y);
      const base = selectionDrag.baseSelection;
      let hits: SelectedObject[] = [];
      if (Math.hypot(width, height) >= 3) {
        const svg = svgRef.current;
        const candidates = svg
          ? Array.from(svg.querySelectorAll<SVGPathElement>("path[data-path-id]")).flatMap((element) => {
            const layerId = element.dataset.layerId;
            const pathId = element.dataset.pathId;
            const layer = document.layers.find((item) => item.id === layerId);
            const path = layer?.paths.find((item) => item.id === pathId);
            if (!layer || !path || !layerId || !pathId) return [];
            const box = element.getBBox();
            return [{
              layerId,
              pathId,
              x: box.x + (path.offsetX ?? 0),
              y: box.y + (path.offsetY ?? 0),
              width: box.width,
              height: box.height
            }];
          })
          : [];
        const marqueeRect = {
          x: Math.min(selectionDrag.startPoint.x, endPoint.x),
          y: Math.min(selectionDrag.startPoint.y, endPoint.y),
          width,
          height
        };
        hits = getPathsIntersectingBounds(candidates, marqueeRect);
      }
      const combined = new Map<string, SelectedObject>();
      [...base, ...hits].forEach((item) => combined.set(item.layerId + ":" + item.pathId, item));
      const nextSelection = [...combined.values()];
      applySelection(nextSelection);
      if (hits.length > 0) setActiveLayerId(hits[hits.length - 1].layerId);
      marquee.current = null;
      setMarqueeBounds(null);
    }
    if (drawing.current && drawingKind.current !== "pen" && activePathRef.current && gestureStart.current) {
      const pathId = activePathRef.current;
      const originalDocument = gestureStart.current;
      setHistory((current) => {
        const path = current.present.layers.flatMap((layer) => layer.paths).find((item) => item.id === pathId);
        return path && path.d.length === 0 ? { ...current, present: originalDocument } : current;
      });
    }
    if (drawing.current || dragging.current || nodeDragging.current) finishGesture();
    drawing.current = false;
    dragging.current = null;
    nodeDragging.current = null;
    samples.current = [];
    activePathRef.current = null;
    drawingStartPoint.current = null;
    drawingKind.current = null;
  }

  function onCanvasDoubleClick(event: ReactMouseEvent<SVGSVGElement>) {
    if (tool !== "node") return;
    const target = event.target as SVGElement;
    const pathElement = target.closest<SVGPathElement>("path[data-path-id]");
    const pathId = pathElement?.dataset.pathId;
    const layerId = pathElement?.dataset.layerId;
    const layer = document.layers.find((item) => item.id === layerId);
    const path = layer?.paths.find((item) => item.id === pathId);
    if (!pathElement || !path || !layer || layer.locked || !layerId || !pathId) return;

    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const screenPoint = event.currentTarget.createSVGPoint();
    screenPoint.x = event.clientX;
    screenPoint.y = event.clientY;
    const point = screenPoint.matrixTransform(matrix.inverse());
    const inserted = insertPathAnchorAtPoint(
      path.d,
      point.x - (path.offsetX ?? 0),
      point.y - (path.offsetY ?? 0)
    );
    if (!inserted) return;

    const bounds = pathElement.getBBox();
    commitDocument((current) => updatePath(current, layerId, pathId, { d: inserted.d }));
    setActiveLayerId(layerId);
    setSelectedLayerId(layerId);
    setSelectedPathId(pathId);
    setSelectedObjects([{
      layerId, pathId,
      x: bounds.x + (path.offsetX ?? 0),
      y: bounds.y + (path.offsetY ?? 0),
      width: bounds.width,
      height: bounds.height
    }]);
    setSelectionBounds({
      x: bounds.x + (path.offsetX ?? 0),
      y: bounds.y + (path.offsetY ?? 0),
      width: bounds.width,
      height: bounds.height
    });
    setActiveNodeIndex(inserted.index);
    event.preventDefault();
  }

  function exportSvg() {
    const blob = new Blob([serializeSvg(document)], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement("a");
    anchor.href = url;
    anchor.download = "inkvector-artwork.svg";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function importSvg(file?: File) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const source = String(reader.result ?? "");
      const parsed = new DOMParser().parseFromString(source, "image/svg+xml");
      if (parsed.querySelector("parsererror") || parsed.documentElement.tagName.toLowerCase() !== "svg") {
        window.alert("SVGファイルを読み込めませんでした。");
        return;
      }
      const root = parsed.documentElement;
      const width = Number.parseFloat(root.getAttribute("width") ?? "") || document.width;
      const height = Number.parseFloat(root.getAttribute("height") ?? "") || document.height;
      const paths = Array.from(root.querySelectorAll("path")).map((element) => {
        const translation = (element.getAttribute("transform") ?? "").match(/translate\(\s*(-?[\d.]+)(?:[,\s]+(-?[\d.]+))?\s*\)/);
        const importedGroups: string[] = [];
        let ancestor = element.parentElement;
        while (ancestor && ancestor !== root) {
          if (ancestor.tagName.toLowerCase() === "g") {
            const groupId = ancestor.getAttribute("data-inkvector-group")?.trim();
            if (groupId && groupId.length <= 256) importedGroups.push(groupId);
          }
          ancestor = ancestor.parentElement;
        }
        importedGroups.reverse();
        return {
          id: crypto.randomUUID(),
          ...(importedGroups.length > 0 ? {
            groupId: importedGroups[importedGroups.length - 1],
            ...(importedGroups.length > 1 ? { parentGroupIds: importedGroups.slice(0, -1) } : {})
          } : {}),
          d: element.getAttribute("d") ?? "",
          stroke: element.getAttribute("stroke") ?? "#20242d",
          strokeWidth: Number.parseFloat(element.getAttribute("stroke-width") ?? "2") || 2,
          fill: element.getAttribute("fill") ?? "none",
          offsetX: translation ? Number(translation[1]) : 0,
          offsetY: translation ? Number(translation[2] ?? 0) : 0
        };
      }).filter((path) => path.d.length > 0);
      commitDocument(() => ({
        version: 1, width, height,
        layers: [{ id: "layer-imported", name: "インポート", visible: true, locked: false, opacity: 1, paths }]
      }));
      setActiveLayerId("layer-imported");
      clearSelection();
    };
    reader.readAsText(file);
  }

  function addNewLayer() {
    const layer = createLayer(crypto.randomUUID(), `レイヤー ${document.layers.length + 1}`);
    commitDocument((current) => addLayer(current, layer));
    setActiveLayerId(layer.id);
    clearSelection();
  }

  function deleteLayer(layerId: string) {
    if (document.layers.length <= 1) return;
    const removedIndex = document.layers.findIndex((layer) => layer.id === layerId);
    const next = removeLayer(document, layerId);
    commitDocument(() => next);
    if (activeLayerId === layerId) {
      setActiveLayerId(next.layers[Math.min(removedIndex, next.layers.length - 1)].id);
    }
    if (selectedObjects.some((item) => item.layerId === layerId)) {
      applySelection(selectedObjects.filter((item) => item.layerId !== layerId));
    }
  }

  function changeLayer(layerId: string, updates: Parameters<typeof updateLayer>[2]) {
    commitDocument((current) => updateLayer(current, layerId, updates));
  }

  function reorderLayer(layerId: string, direction: "up" | "down") {
    commitDocument((current) => moveLayer(current, layerId, direction));
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.target instanceof HTMLElement &&
          event.target.matches("input, textarea, select, [contenteditable='true']")) return;
      if (event.key === "Escape") {
        dragging.current = null;
        marquee.current = null;
        setMarqueeBounds(null);
        clearSelection();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        setHistory((current) => event.shiftKey ? redoDocumentHistory(current) : undoDocumentHistory(current));
        clearSelection();
        return;
      }
      if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "a") {
        event.preventDefault();
        setTool("node");
        setActiveNodeIndex(null);
        return;
      }
      if (selectedObjects.length === 0) return;

      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        if (tool === "node" && activeNodeIndex !== null && selectedPath) deleteActiveNode();
        else deleteSelection();
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
        event.preventDefault();
        duplicateSelection();
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "g") {
        event.preventDefault();
        if (event.shiftKey) ungroupSelection();
        else groupSelection();
        return;
      }

      const step = event.shiftKey ? 10 : 1;
      const delta = event.key === "ArrowLeft" ? [-step, 0]
        : event.key === "ArrowRight" ? [step, 0]
        : event.key === "ArrowUp" ? [0, -step]
        : event.key === "ArrowDown" ? [0, step] : null;
      if (delta) {
        event.preventDefault();
        translateSelection(delta[0], delta[1]);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedPathId, selectedLayerId, selectedPath, selectedLayer, selectedObjects, tool, activeNodeIndex]);

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">I</span><div><strong>InkVector</strong><small>by Axral</small></div></div>
        <div className="document-name">Untitled artwork <span>SVG</span></div>
        <div className="top-actions">
          <button className="quiet-button history-button" onClick={() => setHistory((current) => undoDocumentHistory(current))}
            disabled={history.past.length === 0} title="元に戻す (Ctrl / ⌘ + Z)" aria-label="元に戻す">↶</button>
          <button className="quiet-button history-button" onClick={() => setHistory((current) => redoDocumentHistory(current))}
            disabled={history.future.length === 0} title="やり直す (Ctrl / ⌘ + Shift + Z)" aria-label="やり直す">↷</button>
          <label className="quiet-button import-button">開く<input type="file" accept=".svg,image/svg+xml" onChange={(event) => importSvg(event.target.files?.[0])} /></label>
          <button className="primary-button" onClick={exportSvg}>SVGを書き出す</button>
        </div>
      </header>
      <div className="workspace">
        <aside className="tool-rail" aria-label="ツール">
          <button className={tool === "select" ? "tool active" : "tool"} title="選択" onClick={() => setTool("select")}>↖</button>
          <button className={tool === "pen" ? "tool active" : "tool"} title="ペン" onClick={() => setTool("pen")}>✎</button>
          <button className={tool === "node" ? "tool active" : "tool"} title="ノード編集 (A)" onClick={() => { setTool("node"); setActiveNodeIndex(null); }}>A</button>
          <button className={tool === "rectangle" ? "tool active" : "tool"} title="四角形" onClick={() => setTool("rectangle")}>▭</button>
          <button className={tool === "ellipse" ? "tool active" : "tool"} title="楕円" onClick={() => setTool("ellipse")}>◯</button>
          <button className={tool === "line" ? "tool active" : "tool"} title="直線" onClick={() => setTool("line")}>／</button>
          <button className={tool === "hand" ? "tool active" : "tool"} title="手のひら" onClick={() => setTool("hand")}>✋</button>
          <div className="rail-divider" />
          <label className="color-control" title="線の色"><input type="color" value={stroke} onChange={(event) => setStroke(event.target.value)} /></label>
        </aside>
        <section className="canvas-area">
          <div className="canvas-toolbar">
            <span>キャンバス</span>
            <span>{document.width} × {document.height} px</span>
            <div className="zoom-controls" aria-label="ズーム操作">
              <button type="button" onClick={() => zoomBy(1 / 1.25)} aria-label="縮小" title="縮小">−</button>
              <span aria-live="polite">{Math.round(viewport.zoom * 100)}%</span>
              <button type="button" onClick={() => zoomBy(1.25)} aria-label="拡大" title="拡大">＋</button>
              <button type="button" className="zoom-reset" onClick={resetViewport} title="表示をリセット">全体表示</button>
            </div>
            <span className="mode-label">{tool === "node" ? "ノード編集：ドラッグで形状変更／ダブルクリックでノード追加" : tool === "pen" ? "ペンで描画（曲線補間）" : tool === "rectangle" ? "ドラッグで四角形を作成" : tool === "ellipse" ? "ドラッグで楕円を作成" : tool === "line" ? "ドラッグで直線を作成" : tool === "select" ? "ドラッグで範囲選択・Shift+クリックで追加選択" : "ドラッグでキャンバスを移動"}</span>
          </div>
          <div className="canvas-stage" onWheel={onCanvasWheel}>
            <svg ref={svgRef} className="artboard" viewBox={`0 0 ${document.width} ${document.height}`}
              onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp} onDoubleClick={onCanvasDoubleClick} style={{
                touchAction: "none",
                cursor: tool === "select" ? "move" : tool === "hand" ? "grab" : "crosshair",
                transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})`,
                transformOrigin: "top left"
              }}>
              <rect width={document.width} height={document.height} fill="white" />
              {document.layers.filter((layer) => layer.visible).flatMap((layer) =>
                layer.paths.map((path) => <path key={path.id} data-path-id={path.id} data-layer-id={layer.id}
                  d={path.d} transform={(path.offsetX ?? 0) !== 0 || (path.offsetY ?? 0) !== 0
                    ? `translate(${path.offsetX ?? 0} ${path.offsetY ?? 0})` : undefined}
                  stroke={path.stroke} strokeWidth={path.strokeWidth} fill={path.fill}
                  strokeLinecap="round" strokeLinejoin="round" opacity={layer.opacity}
                  pointerEvents={tool === "select" || tool === "node" ? "visiblePainted" : "none"} />)
              )}
              {tool === "node" && selectedPath && selectedLayer && !selectedLayer.locked && (
                <>
                  {(getEditablePathHandles(selectedPath.d) ?? []).map((handle) => (
                    <g key={`${handle.index}:${handle.role}`}>
                      <line className="node-handle-line"
                        x1={handle.anchorX + (selectedPath.offsetX ?? 0)}
                        y1={handle.anchorY + (selectedPath.offsetY ?? 0)}
                        x2={handle.x + (selectedPath.offsetX ?? 0)}
                        y2={handle.y + (selectedPath.offsetY ?? 0)} />
                      <circle data-node-index={handle.index} data-handle-role={handle.role}
                        data-path-id={selectedPath.id} data-layer-id={selectedLayer.id}
                        className="node-handle control-handle"
                        cx={handle.x + (selectedPath.offsetX ?? 0)}
                        cy={handle.y + (selectedPath.offsetY ?? 0)} r={4} />
                    </g>
                  ))}
                  {(getEditablePathAnchors(selectedPath.d) ?? []).map((anchor) => (
                    <circle key={anchor.index} data-node-index={anchor.index}
                      data-path-id={selectedPath.id} data-layer-id={selectedLayer.id}
                      className={activeNodeIndex === anchor.index ? "node-handle active" : "node-handle"}
                      cx={anchor.x + (selectedPath.offsetX ?? 0)}
                      cy={anchor.y + (selectedPath.offsetY ?? 0)} r={4.5} />
                  ))}
                </>
              )}
              {selectedObjects.map((item) => {
                const layer = document.layers.find((candidate) => candidate.id === item.layerId);
                return layer?.visible ? (
                  <rect key={`${item.layerId}:${item.pathId}`} className="selection-outline"
                    x={item.x} y={item.y}
                    width={Math.max(item.width, 1)} height={Math.max(item.height, 1)} />
                ) : null;
              })}
              {selectionBounds && selectedObjects.length > 1 && (
                <rect className="selection-group-outline" x={selectionBounds.x} y={selectionBounds.y}
                  width={Math.max(selectionBounds.width, 1)} height={Math.max(selectionBounds.height, 1)} />
              )}
              {marqueeBounds && (
                <rect className="marquee-selection" x={marqueeBounds.x} y={marqueeBounds.y}
                  width={marqueeBounds.width} height={marqueeBounds.height} />
              )}
            </svg>
          </div>
          <footer className="statusbar"><span>Web / Desktop 共通エディター基盤</span><span>{activeLayer.name} · {activeLayer.paths.length} paths</span></footer>
        </section>
        <aside className="inspector">
          <div className="panel-heading layer-panel-heading">
            <span>レイヤー</span>
            <button className="add-layer-button" onClick={addNewLayer} aria-label="レイヤーを追加" title="レイヤーを追加">＋</button>
          </div>
          <div className="layer-list">
            {[...document.layers].reverse().map((layer) => {
              const index = document.layers.findIndex((item) => item.id === layer.id);
              const selected = layer.id === activeLayer.id;
              return (
                <div className={selected ? "layer-card selected" : "layer-card"} key={layer.id}>
                  <div className="layer-main">
                    <button className="layer-icon-button" onClick={() => changeLayer(layer.id, { visible: !layer.visible })}
                      aria-label={layer.visible ? "レイヤーを非表示" : "レイヤーを表示"} title={layer.visible ? "非表示" : "表示"}>
                      {layer.visible ? "◉" : "○"}
                    </button>
                    <button className="layer-name-button" onClick={() => {
                      setActiveLayerId(layer.id);
                      setSelectedPathId(null);
                      setSelectedLayerId(null);
                      setSelectionBounds(null);
                    }} title="このレイヤーを選択">
                      <span className="layer-thumb">▱</span><span>{layer.name}</span><small>{layer.paths.length}</small>
                    </button>
                  </div>
                  <div className="layer-actions">
                    <button onClick={() => reorderLayer(layer.id, "up")} disabled={index === document.layers.length - 1}
                      aria-label="レイヤーを上へ" title="上へ">↑</button>
                    <button onClick={() => reorderLayer(layer.id, "down")} disabled={index === 0}
                      aria-label="レイヤーを下へ" title="下へ">↓</button>
                    <button onClick={() => changeLayer(layer.id, { locked: !layer.locked })}
                      aria-label={layer.locked ? "ロック解除" : "ロック"} title={layer.locked ? "ロック解除" : "ロック"}>
                      {layer.locked ? "🔒" : "◇"}
                    </button>
                    <button onClick={() => deleteLayer(layer.id)} disabled={document.layers.length === 1}
                      aria-label="レイヤーを削除" title="レイヤーを削除">×</button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="panel-heading group-tree-heading">
            <span>グループ階層</span>
            <small>{groupLabels.size} groups</small>
          </div>
          <div className="group-tree">
            {activeGroupTree.length > 0
              ? renderGroupTree(activeGroupTree)
              : <p className="inspector-note group-tree-empty">このレイヤーにグループはありません。複数のオブジェクトを選択してグループ化できます。</p>}
          </div>
          <div className="panel-heading properties-heading">オブジェクト</div>
          {selectedObjects.length > 1 ? (
            <>
              <p className="inspector-note">{selectedObjects.length}個のオブジェクトを選択中です。ドラッグまたは矢印キーでまとめて移動できます。</p>
              <div className="object-actions">
                <button className="object-action-button" onClick={duplicateSelection}>複製</button>
                <button className="object-action-button danger" onClick={deleteSelection}>削除</button>
                <button className="object-action-button" disabled={!canGroupSelection()} onClick={groupSelection}>グループ化</button>
                <button className="object-action-button" disabled={!hasGroupedSelection()} onClick={ungroupSelection}>グループ解除</button>
              </div>
              <div className="alignment-grid" role="group" aria-label="複数オブジェクトの整列">
                <button type="button" title="左揃え" aria-label="左揃え" onClick={() => alignSelection("left")}>⇤</button>
                <button type="button" title="左右中央揃え" aria-label="左右中央揃え" onClick={() => alignSelection("center-horizontal")}>↔</button>
                <button type="button" title="右揃え" aria-label="右揃え" onClick={() => alignSelection("right")}>⇥</button>
                <button type="button" title="上揃え" aria-label="上揃え" onClick={() => alignSelection("top")}>⇡</button>
                <button type="button" title="上下中央揃え" aria-label="上下中央揃え" onClick={() => alignSelection("center-vertical")}>↕</button>
                <button type="button" title="下揃え" aria-label="下揃え" onClick={() => alignSelection("bottom")}>⇣</button>
              </div>
              <p className="inspector-note">整列は選択オブジェクト全体の外接範囲を基準にします。ロック中のレイヤーは移動しません。グループ化は同一レイヤー内のオブジェクトに対応します（Ctrl / ⌘ + G、解除は Ctrl / ⌘ + Shift + G）。</p>
            </>
          ) : selectedPath ? (
            <>
              <p className="inspector-note">{tool === "node" ? (getEditablePathAnchors(selectedPath.d) === null ? "このパスのSVGコマンドはノード編集に未対応です。M / L / H / V / Q / C を使用するパスに対応します。" : "表示されたアンカーポイントをドラッグして形状を編集できます。編集はUndoで戻せます。") : "パスを選択中です。ドラッグまたは矢印キーで移動できます。"}</p>
              {tool === "node" && activeNodeIndex !== null && (
                <div className="object-actions">
                  <button className="object-action-button danger" disabled={(selectedLayer?.locked ?? true) || removePathAnchor(selectedPath.d, activeNodeIndex) === null}
                    onClick={deleteActiveNode}>選択ノードを削除</button>
                </div>
              )}
              <div className="object-actions">
                <button className="object-action-button" disabled={selectedLayer?.locked ?? true} onClick={duplicateSelection}>複製</button>
                <button className="object-action-button danger" disabled={selectedLayer?.locked ?? true} onClick={deleteSelection}>削除</button>
              </div>
              <div className="object-properties">
                <label className="property-label" htmlFor="selected-stroke-color"><span>線の色</span><input id="selected-stroke-color" className="property-color" type="color"
                  value={selectedStrokeColor} disabled={selectedLayer?.locked ?? true}
                  onChange={(event) => changeSelectedPath({ stroke: event.target.value })} /></label>
                <label className="property-label" htmlFor="selected-stroke-width"><span>線幅</span><strong>{selectedPath.strokeWidth}px</strong></label>
                <input id="selected-stroke-width" className="width-slider" type="range" min="0.1" max="128" step="0.1"
                  value={Math.max(0.1, Math.min(128, selectedPath.strokeWidth))}
                  disabled={selectedLayer?.locked ?? true}
                  onChange={(event) => changeSelectedPath({ strokeWidth: Number(event.target.value) })} />
                <label className="property-label fill-toggle-label" htmlFor="selected-fill-enabled">
                  <span>塗りつぶし</span>
                  <input id="selected-fill-enabled" type="checkbox" checked={selectedPath.fill !== "none"}
                    disabled={selectedLayer?.locked ?? true}
                    onChange={(event) => changeSelectedPath({ fill: event.target.checked ? selectedFillColor : "none" })} />
                </label>
                <label className="property-label" htmlFor="selected-fill-color"><span>塗りの色</span><input id="selected-fill-color" className="property-color" type="color"
                  value={selectedFillColor} disabled={(selectedLayer?.locked ?? true) || selectedPath.fill === "none"}
                  onChange={(event) => changeSelectedPath({ fill: event.target.value })} /></label>
              </div>
            </>
          ) : (
            <p className="inspector-note">選択ツールでパスをクリックするか、空白部分からドラッグして範囲選択できます。Shift+クリック／ドラッグで選択を追加できます。</p>
          )}
          <div className="panel-heading properties-heading">レイヤー設定</div>
          <label className="property-label"><span>不透明度</span><strong>{Math.round(activeLayer.opacity * 100)}%</strong></label>
          <input className="width-slider" aria-label="レイヤーの不透明度" type="range" min="0" max="1" step="0.05"
            value={activeLayer.opacity} onChange={(event) => changeLayer(activeLayer.id, { opacity: Number(event.target.value) })} />
          <div className="panel-heading properties-heading">ブラシ設定</div>
          <label className="property-label"><span>線幅</span><strong>{strokeWidth}px</strong></label>
          <input className="width-slider" type="range" min="1" max="32" value={strokeWidth} onChange={(event) => setStrokeWidth(Number(event.target.value))} />
          <p className="inspector-note">描画時は曲線補間と微小なポインター移動の間引きを使用します。Deleteで削除、Ctrl / ⌘ + Dで複製、矢印キーで1px移動（Shift併用で10px）できます。</p>
        </aside>
      </div>
    </main>
  );
}
