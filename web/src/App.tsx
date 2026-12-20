import { useRef, useState, type PointerEvent } from "react";
import {
  addLayer,
  createDocument,
  createLayer,
  moveLayer,
  pathDataFromPoints,
  removeLayer,
  serializeSvg,
  updateLayer,
  type VectorDocument
} from "./core/document";

type Tool = "pen" | "select" | "hand";

export default function App() {
  const [document, setDocument] = useState<VectorDocument>(() => createDocument());
  const [activeLayerId, setActiveLayerId] = useState("layer-1");
  const [tool, setTool] = useState<Tool>("pen");
  const [stroke, setStroke] = useState("#20242d");
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [activePath, setActivePath] = useState<string | null>(null);
  const samples = useRef<Array<{ x: number; y: number }>>([]);
  const drawing = useRef(false);
  const activeLayer = document.layers.find((layer) => layer.id === activeLayerId) ?? document.layers[0];
  const activeLayerIndex = document.layers.findIndex((layer) => layer.id === activeLayer.id);

  function pointFromEvent(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(document.width, (event.clientX - bounds.left) * document.width / bounds.width)),
      y: Math.max(0, Math.min(document.height, (event.clientY - bounds.top) * document.height / bounds.height))
    };
  }

  function onPointerDown(event: PointerEvent<SVGSVGElement>) {
    if (tool !== "pen" || activeLayer.locked || !activeLayer.visible) return;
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
    if (!drawing.current || !activePath) return;
    samples.current = [...samples.current, pointFromEvent(event)];
    const d = pathDataFromPoints(samples.current);
    setDocument((current) => ({
      ...current,
      layers: current.layers.map((layer) => layer.id === activeLayer.id ? {
        ...layer, paths: layer.paths.map((path) => path.id === activePath ? { ...path, d } : path)
      } : layer)
    }));
  }

  function onPointerUp() {
    drawing.current = false;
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
      const paths = Array.from(root.querySelectorAll("path")).map((element) => ({
        id: crypto.randomUUID(),
        d: element.getAttribute("d") ?? "",
        stroke: element.getAttribute("stroke") ?? "#20242d",
        strokeWidth: Number.parseFloat(element.getAttribute("stroke-width") ?? "2") || 2,
        fill: element.getAttribute("fill") ?? "none"
      })).filter((path) => path.d.length > 0);
      setDocument({
        version: 1, width, height,
        layers: [{ id: "layer-imported", name: "インポート", visible: true, locked: false, opacity: 1, paths }]
      });
      setActiveLayerId("layer-imported");
    };
    reader.readAsText(file);
  }

  function addNewLayer() {
    const layer = createLayer(crypto.randomUUID(), `レイヤー ${document.layers.length + 1}`);
    setDocument((current) => addLayer(current, layer));
    setActiveLayerId(layer.id);
  }

  function deleteLayer(layerId: string) {
    if (document.layers.length <= 1) return;
    const removedIndex = document.layers.findIndex((layer) => layer.id === layerId);
    const next = removeLayer(document, layerId);
    setDocument(next);
    if (activeLayerId === layerId) {
      setActiveLayerId(next.layers[Math.min(removedIndex, next.layers.length - 1)].id);
    }
  }

  function changeLayer(layerId: string, updates: Parameters<typeof updateLayer>[2]) {
    setDocument((current) => updateLayer(current, layerId, updates));
  }

  function reorderLayer(layerId: string, direction: "up" | "down") {
    setDocument((current) => moveLayer(current, layerId, direction));
  }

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
          <div className="canvas-toolbar"><span>キャンバス</span><span>{document.width} × {document.height} px</span><span className="mode-label">{tool === "pen" ? "ペンで描画できます" : "準備中のツール"}</span></div>
          <div className="canvas-stage">
            <svg className="artboard" viewBox={`0 0 ${document.width} ${document.height}`}
              onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp} style={{ touchAction: "none", cursor: tool === "pen" ? "crosshair" : "default" }}>
              <rect width={document.width} height={document.height} fill="white" />
              {document.layers.filter((layer) => layer.visible).flatMap((layer) =>
                layer.paths.map((path) => <path key={path.id} d={path.d} stroke={path.stroke}
                  strokeWidth={path.strokeWidth} fill={path.fill} strokeLinecap="round" strokeLinejoin="round"
                  opacity={layer.opacity} />)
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
                    <button className="layer-name-button" onClick={() => setActiveLayerId(layer.id)} title="このレイヤーを選択">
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
          <div className="panel-heading properties-heading">レイヤー設定</div>
          <label className="property-label"><span>不透明度</span><strong>{Math.round(activeLayer.opacity * 100)}%</strong></label>
          <input className="width-slider" aria-label="レイヤーの不透明度" type="range" min="0" max="1" step="0.05"
            value={activeLayer.opacity} onChange={(event) => changeLayer(activeLayer.id, { opacity: Number(event.target.value) })} />
          <div className="panel-heading properties-heading">ブラシ設定</div>
          <label className="property-label"><span>線幅</span><strong>{strokeWidth}px</strong></label>
          <input className="width-slider" type="range" min="1" max="32" value={strokeWidth} onChange={(event) => setStrokeWidth(Number(event.target.value))} />
          <p className="inspector-note">レイヤーの追加・選択・表示・ロック・順序変更に対応しました。選択したレイヤーに描画されます。</p>
        </aside>
      </div>
    </main>
  );
}
