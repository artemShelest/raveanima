import { clone, createEditor, evaluate, nodeBounds, type AnimaDocument, type Bounds } from "@raveanima/core";
import { pixelDiff, rasterize } from "./sheet.js";
import type { PartResult } from "./regroup.js";

const TAIL_KEYS: [number, number][] = [[0, 0], [0.5, 25], [1, 0], [1.5, -25], [2, 0]];
const HEAD_LIFT = -40;
const HEAD_TIMES = [2, 2.5, 3];
const DURATION = 3;
const SAMPLES = 9;
const DIFF_THRESHOLD = 32;
// Stroke half-width plus antialiasing around a part's geometric bounds.
const REGION_PAD = 6;

export interface MotionCheck {
  part: string | null;
  node?: string;
  window: [number, number];
  outsideRegionPx?: number;
  insideRegionPx?: number;
}

export interface Smoke {
  doc: AnimaDocument;
  tail: MotionCheck;
  head: MotionCheck;
  sampleTimes: number[];
}

const named = (parts: PartResult[], word: RegExp): PartResult | undefined =>
  parts.filter((p) => word.test(p.name)).sort((a, b) => a.name.length - b.name.length)[0];

function sweep(doc: AnimaDocument, id: string, times: number[]): Bounds[] {
  return times.flatMap((t) => nodeBounds(evaluate(doc, t), id) ?? []).map((b) => ({ x: b.x - REGION_PAD, y: b.y - REGION_PAD, width: b.width + 2 * REGION_PAD, height: b.height + 2 * REGION_PAD }));
}

// Pixels that change while only this part moves, split into inside and outside the region it sweeps.
function measure(doc: AnimaDocument, check: MotionCheck, times: number[]): MotionCheck {
  if (!check.node) return check;
  const inWindow = times.filter((t) => t >= check.window[0] && t <= check.window[1]);
  const region = sweep(doc, check.node, inWindow);
  const inside = (x: number, y: number) => region.some((b) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height);
  const rest = rasterize(doc, check.window[0]);
  let outsideRegionPx = 0;
  let insideRegionPx = 0;
  for (const t of inWindow) {
    const frame = rasterize(doc, t);
    outsideRegionPx = Math.max(outsideRegionPx, pixelDiff(rest, frame, DIFF_THRESHOLD, (x, y) => !inside(x, y)).differing);
    insideRegionPx = Math.max(insideRegionPx, pixelDiff(rest, frame, DIFF_THRESHOLD, inside).differing);
  }
  return { ...check, outsideRegionPx, insideRegionPx };
}

// The same motion request for every case: the tail wags about its pivot, then the head lifts and settles.
export function animateSmoke(recognized: AnimaDocument, parts: PartResult[]): Smoke {
  const ed = createEditor(clone(recognized));
  const tail = named(parts, /tail/i);
  const head = named(parts, /head/i);
  ed.execute("anim.new", { name: "smoke", loop: "none", duration: DURATION });
  if (tail) for (const [time, value] of TAIL_KEYS) ed.execute("keyframe.set", { nodeId: tail.node, prop: "transform.rotation", time, value });
  if (head) {
    const y = ed.doc.nodes[head.node]!.transform.y;
    HEAD_TIMES.forEach((time, i) => ed.execute("keyframe.set", { nodeId: head.node, prop: "transform.y", time, value: i === 1 ? y + HEAD_LIFT : y }));
  }
  const sampleTimes = Array.from({ length: SAMPLES }, (_, i) => +((DURATION * i) / (SAMPLES - 1)).toFixed(3));
  const tailCheck: MotionCheck = { part: tail?.name ?? null, node: tail?.node, window: [TAIL_KEYS[0]![0], TAIL_KEYS.at(-1)![0]] };
  const headCheck: MotionCheck = { part: head?.name ?? null, node: head?.node, window: [HEAD_TIMES[0]!, HEAD_TIMES.at(-1)!] };
  return { doc: ed.doc, tail: measure(ed.doc, tailCheck, sampleTimes), head: measure(ed.doc, headCheck, sampleTimes), sampleTimes };
}
