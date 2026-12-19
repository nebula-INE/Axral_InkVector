import { describe, expect, it } from "vitest";
import { createDocument, pathDataFromPoints, serializeSvg } from "./document";

describe("InkVector document foundation", () => {
  it("creates a valid empty document with one editable layer", () => {
    const document = createDocument(640, 480);
    expect(document.version).toBe(1);
    expect(document.width).toBe(640);
    expect(document.layers).toHaveLength(1);
    expect(document.layers[0].visible).toBe(true);
  });

  it("converts pointer samples to deterministic SVG path data", () => {
    expect(pathDataFromPoints([{ x: 1, y: 2 }, { x: 3.14159, y: 4 }]))
      .toBe("M 1.00 2.00 L 3.14 4.00");
    expect(pathDataFromPoints([])).toBe("");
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

  it("escapes SVG attribute values", () => {
    const document = createDocument();
    document.layers[0].paths.push({
      id: "p1", d: 'M 0 0" onload="alert(1)', stroke: "#000", strokeWidth: 1, fill: "none"
    });
    expect(serializeSvg(document)).toContain("&quot; onload=&quot;");
  });
});
