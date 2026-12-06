// Estimate, not an exporter: the shape keyframes a Lottie export would need to carry line boil, one hold key per
// drawing per drawn shape, in the exporter's own path encoding (3 decimals). Ink bands would add their own copies.
import { boiled, docStyle, evaluateFrame, nodeContours, type AnimaDocument } from "@raveanima/core";
import { frameCount } from "./scenes.js";

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export interface BoilBake {
  drawings: number;
  shapes: number;
  json: string;
}

export function boilBakeKeys(doc: AnimaDocument): BoilBake | null {
  const { boil, cadence } = docStyle(doc);
  if (!(boil > 0)) return null;
  const n = frameCount(doc);
  const drawingFrames = Array.from({ length: Math.ceil(n / cadence) }, (_, i) => i * cadence);
  const keys: Record<string, unknown[]> = {};
  for (const f of drawingFrames) {
    const d = boiled(evaluateFrame(doc, f / doc.fps));
    for (const node of Object.values(d.nodes)) {
      if (node.type === "group" || node.type === "image" || node.type === "text" || !node.visible) continue;
      const shapes = nodeContours(node).map((c) => ({
        i: c.points.map((p) => [r3(p.inX), r3(p.inY)]),
        o: c.points.map((p) => [r3(p.outX), r3(p.outY)]),
        v: c.points.map((p) => [r3(p.x), r3(p.y)]),
        c: c.closed,
      }));
      (keys[node.id] ??= []).push({ t: f, s: shapes, h: 1 });
    }
  }
  return { drawings: drawingFrames.length, shapes: Object.keys(keys).length, json: JSON.stringify(keys) };
}
