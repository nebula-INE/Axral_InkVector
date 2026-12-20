import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  addLayer,
  createDocument,
  createLayer,
  duplicatePath,
  moveLayer,
  pathDataFromPoints,
  removeLayer,
  removePath,
  serializeSvg,
  translatePath,
  updateLayer,
  updatePath,
  type VectorDocument
} from "./core/document";

type Tool = "pen" | "select" | "hand";
type SelectionBounds = { x: number; y: number; width: number; height: number };
type DragState = {
  layerId: string;
  pathId: string;
  startPoint: { x: number; y: number };
  startOffsetX: number;
  startOffsetY: number;
  bounds: SelectionBounds;
};

function isHexColor(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

export default function App() {
  const [document, setDocument] = useState<VectorDocument>(() => createDocument());
  const [activeLayerId, setActiveLayerId] = useState("layer-1");
  const [tool, setTool] = useState<Tool>("pen");
  const [stroke, setStroke] = useState("#20242d");
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [selectedPathId, setSelectedPathId] = useState<string | null>(null);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [selectionBounds, setSelectionBounds] = useState<SelectionBounds | null>(null);
  const samples = useRef<Array<{ x: number; y: number }>>([]);
  const drawing = useRef(false);
  const dragging = useRef<DragState | null>(null);
  const activeLayer = document.layers.find((layer) => layer.id === activeLayerId) ?? document.layers[0];
  const selectedLayer = document.layers.find((layer) => layer.id === selectedLayerId);
  const selectedPath = selectedLayer?.paths.find((path) => path.id === selectedPathId);
  const selectedStrokeColor = selectedPath && isHexColor(selectedPath.stroke) ? selectedPath.stroke : "#20242d";
  const selectedFillColor = selectedPath && isHexColor(selectedPath.fill) ? selectedPath.fill : "#ffffff";

  function changeSelectedPath(updates: Parameters<typeof updatePath>[3]) {
    if (!selectedPathId || !selectedLayerId || !selectedLayer || selectedLayer.locked) return;
    setDocument((current) => updatePath(current, selectedLayerId, selectedPathId, updates));
  }

  function pointFromEvent(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(document.width, (event.clientX - bounds.left) * document.width / bounds.width)),
      y: Math.max(0, Math.min(document.height, (event.clientY - bounds.top) * document.height / bounds.height))
    };
  }

  function onPointerDown(event: PointerEvent<SVGSVGElement>) {
    if (tool === "select") {
      const target = event.target as SVGElement;
      const pathElement = target.closest("path[data-path-id]") as SVGPathElement | null;
      const pathId = pathElement?.dataset.pathId;
      const layerId = pathElement?.dataset.layerId;
      const layer = document.layers.find((item) => item.id === layerId);
      const path = layer?.paths.find((item) => item.id === pathId);
      if (!pathElement || !path || !layer || !pathId || !layerId) {
        dragging.current = null;
        setSelectedPathId(null);
        setSelectedLayerId(null);
        setSelectionBounds(null);
        return;
      }

      const box = pathElement.getBBox();
      const offsetX = path.offsetX ?? 0;
      const offsetY = path.offsetY ?? 0;
      const bounds = { x: box.x + offsetX, y: box.y + offsetY, width: box.width, height: box.height };
      setSelectedPathId(pathId);
      setSelectedLayerId(layerId);
      setActiveLayerId(layerId);
      setSelectionBounds(bounds);
      dragging.current = null;
      if (!layer.locked) {
        event.currentTarget.setPointerCapture(event.pointerId);
        dragging.current = {
          layerId, pathId, startPoint: pointFromEvent(event),
          startOffsetX: offsetX, startOffsetY: offsetY, bounds
        };
      }
      return;
    }

    if (tool !== "pen" || activeLayer.locked || !activeLayer.visible) return;
    setSelectedPathId(null);
    setSelectedLayerId(null);
    setSelectionBounds(null);
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    samples.current = [pointFromEvent(event)];
    const id = crypto.randomUUID();
    setActivePath(id);
    setDocument((current) => ({
      ...current,
      layers: current.layers.map((layer) => layer.id === activeLayer.id ? {
        ...layer,
        paths: [...layer.paths, { id, d: "", stroke, strokeWidth, fill: "none" }]
      } : layer)
    }));
  }

  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    if (drawing.current && activePath) {
      const nextPoint = pointFromEvent(event);
      const previousPoint = samples.current[samples.current.length - 1];
      const distance = previousPoint
        ? Math.hypot(nextPoint.x - previousPoint.x, nextPoint.y - previousPoint.y)
        : Number.POSITIVE_INFINITY;
      if (distance < 0.65) return;
      samples.current = [...samples.current, nextPoint];
      const d = pathDataFromPoints(samples.current);
      setDocument((current) => ({
        ...current,
        layers: current.layers.map((layer) => layer.id === activeLayer.id ? {
          ...layer, paths: layer.paths.map((path) => path.id === activePath ? { ...path, d } : path)
        } : layer)
      }));
      return;
    }

    const drag = dragging.current;
    if (!drag || tool !== "select") return;
    const point = pointFromEvent(event);
    const deltaX = point.x - drag.startPoint.x;
    const deltaY = point.y - drag.startPoint.y;
    setDocument((current) => updatePath(current, drag.layerId, drag.pathId, {
      offsetX: drag.startOffsetX + deltaX,
      offsetY: drag.startOffsetY + deltaY
    }));
    setSelectionBounds({
      ...drag.bounds,
      x: drag.bounds.x + deltaX,
      y: drag.bounds.y + deltaY
    });
  }

  function onPointerUp() {
    drawing.current = false;
    dragging.current = null;
    samples.current = [];
    setActivePath(null);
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
        return {
          id: crypto.randomUUID(),
          d: element.getAttribute("d") ?? "",
          stroke: element.getAttribute("stroke") ?? "#20242d",
          strokeWidth: Number.parseFloat(element.getAttribute("stroke-width") ?? "2") || 2,
          fill: element.getAttribute("fill") ?? "none",
          offsetX: translation ? Number(translation[1]) : 0,
          offsetY: translation ? Number(translation[2] ?? 0) : 0
        };
      }).filter((path) => path.d.length > 0);
      setDocument({
        version: 1, width, height,
        layers: [{ id: "layer-imported", name: "インポート", visible: true, locked: false, opacity: 1, paths }]
      });
      setActiveLayerId("layer-imported");
      setSelectedPathId(null);
      setSelectedLayerId(null);
      setSelectionBounds(null);
    };
    reader.readAsText(file);
  }

  function addNewLayer() {
    const layer = createLayer(crypto.randomUUID(), `レイヤー ${document.layers.length + 1}`);
    setDocument((current) => addLayer(current, layer));
    setActiveLayerId(layer.id);
    setSelectedPathId(null);
    setSelectedLayerId(null);
    setSelectionBounds(null);
  }

  function deleteLayer(layerId: string) {
    if (document.layers.length <= 1) return;
    const removedIndex = document.layers.findIndex((layer) => layer.id === layerId);
    const next = removeLayer(document, layerId);
    setDocument(next);
    if (activeLayerId === layerId) {
      setActiveLayerId(next.layers[Math.min(removedIndex, next.layers.length - 1)].id);
    }
    if (selectedLayerId === layerId) {
      setSelectedPathId(null);
      setSelectedLayerId(null);
      setSelectionBounds(null);
    }
  }

  function changeLayer(layerId: string, updates: Parameters<typeof updateLayer>[2]) {
    setDocument((current) => updateLayer(current, layerId, updates));
  }

  function reorderLayer(layerId: string, direction: "up" | "down") {
    setDocument((current) => moveLayer(current, layerId, direction));
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.target instanceof HTMLElement &&
          event.target.matches("input, textarea, select, [contenteditable='true']")) return;
      if (event.key === "Escape") {
        dragging.current = null;
        setSelectedPathId(null);
        setSelectedLayerId(null);
        setSelectionBounds(null);
        return;
      }
      if (!selectedPathId || !selectedLayerId || !selectedPath || !selectedLayer || selectedLayer.locked) return;

      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        setDocument((current) => removePath(current, selectedLayerId, selectedPathId));
        setSelectedPathId(null);
        setSelectedLayerId(null);
        setSelectionBounds(null);
        return;
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
        event.preventDefault();
        const id = crypto.randomUUID();
        setDocument((current) => duplicatePath(current, selectedLayerId, selectedPathId, id));
        setSelectedPathId(id);
        setSelectionBounds((bounds) => bounds ? { ...bounds, x: bounds.x + 12, y: bounds.y + 12 } : bounds);
        return;
      }

      const step = event.shiftKey ? 10 : 1;
      const delta = event.key === "ArrowLeft" ? [-step, 0]
        : event.key === "ArrowRight" ? [step, 0]
        : event.key === "ArrowUp" ? [0, -step]
        : event.key === "ArrowDown" ? [0, step] : null;
      if (delta) {
        event.preventDefault();
        setDocument((current) => translatePath(current, selectedLayerId, selectedPathId, delta[0], delta[1]));
        setSelectionBounds((bounds) => bounds ? { ...bounds, x: bounds.x + delta[0], y: bounds.y + delta[1] } : bounds);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedPathId, selectedLayerId, selectedPath, selectedLayer]);

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">I</span><div><strong>InkVector</strong><small>by Axral</small></div></div>
        <div className="document-name">Untitled artwork <span>SVG</span></div>
        <div className="top-actions">
          <label className="quiet-button import-button">開く<input type="file" accept=".svg,image/svg+xml" onChange={(event) => importSvg(event.target.files?.[0])} /></label>
          <button className="primary-button" onClick={exportSvg}>SVGを書き出す</button>
        </div>
      </header>
      <div className="workspace">
        <aside className="tool-rail" aria-label="ツール">
          <button className={tool === "select" ? "tool active" : "tool"} title="選択" onClick={() => setTool("select")}>↖</button>
          <button className={tool === "pen" ? "tool active" : "tool"} title="ペン" onClick={() => setTool("pen")}>✎</button>
          <button className={tool === "hand" ? "tool active" : "tool"} title="手のひら" onClick={() => setTool("hand")}>✋</button>
          <div className="rail-divider" />
          <label className="color-control" title="線の色"><input type="color" value={stroke} onChange={(event) => setStroke(event.target.value)} /></label>
        </aside>
        <section className="canvas-area">
          <div className="canvas-toolbar"><span>キャンバス</span><span>{document.width} × {document.height} px</span><span className="mode-label">{tool === "pen" ? "ペンで描画できます（曲線補間）" : tool === "select" ? "クリックで選択・ドラッグで移動" : "手のひらツール（準備中）"}</span></div>
          <div className="canvas-stage">
            <svg className="artboard" viewBox={`0 0 ${document.width} ${document.height}`}
              onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp} style={{ touchAction: "none", cursor: tool === "pen" ? "crosshair" : tool === "select" ? "move" : "default" }}>
              <rect width={document.width} height={document.height} fill="white" />
              {document.layers.filter((layer) => layer.visible).flatMap((layer) =>
                layer.paths.map((path) => <path key={path.id} data-path-id={path.id} data-layer-id={layer.id}
                  d={path.d} transform={(path.offsetX ?? 0) !== 0 || (path.offsetY ?? 0) !== 0
                    ? `translate(${path.offsetX ?? 0} ${path.offsetY ?? 0})` : undefined}
                  stroke={path.stroke} strokeWidth={path.strokeWidth} fill={path.fill}
                  strokeLinecap="round" strokeLinejoin="round" opacity={layer.opacity}
                  pointerEvents={tool === "select" ? "visiblePainted" : "none"} />)
              )}
              {selectionBounds && selectedPath && selectedLayer?.visible && (
                <rect className="selection-outline" x={selectionBounds.x} y={selectionBounds.y}
                  width={Math.max(selectionBounds.width, 1)} height={Math.max(selectionBounds.height, 1)} />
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
          <div className="panel-heading properties-heading">オブジェクト</div>
          {selectedPath ? (
            <>
              <p className="inspector-note">パスを選択中です。ドラッグまたは矢印キーで移動できます。</p>
              <div className="object-actions">
                <button className="object-action-button" disabled={selectedLayer?.locked ?? true}
                  onClick={() => {
                    if (!selectedLayerId || !selectedPathId) return;
                    const id = crypto.randomUUID();
                    setDocument((current) => duplicatePath(current, selectedLayerId, selectedPathId, id));
                    setSelectedPathId(id);
                    setSelectionBounds((bounds) => bounds ? { ...bounds, x: bounds.x + 12, y: bounds.y + 12 } : bounds);
                  }}>複製</button>
                <button className="object-action-button danger" disabled={selectedLayer?.locked ?? true}
                  onClick={() => {
                    if (!selectedLayerId || !selectedPathId) return;
                    setDocument((current) => removePath(current, selectedLayerId, selectedPathId));
                    setSelectedPathId(null);
                    setSelectedLayerId(null);
                    setSelectionBounds(null);
                  }}>削除</button>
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
            <p className="inspector-note">選択ツールでキャンバス上のパスをクリックすると、色や線幅を編集できます。</p>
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
