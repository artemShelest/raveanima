import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { drawnNodes, evaluateFrame, isColor, paintColors, paintShows, parseColor, toOklch, type AnimaDocument, type AnimaNode } from "@raveanima/core";
import { readDocument } from "../../packages/headless/src/io.js";

// Usage and method: RESULTS.md#auto-mode.
const SUBJECT: Record<string, RegExp> = {
  "orange-cat": /cat/i,
  "red-car": /car/i,
  "green-tree": /tree/i,
  "cat-room": /cat/i,
  robot: /robot|head/i,
  walker: /person|walker|man|woman|figure|character/i,
};
// OKLCH hue ranges in degrees; a chroma below MIN_CHROMA is a grey, never a requested colour.
const HUE: Record<string, [number, number][]> = {
  "orange-cat": [[45, 90]],
  "red-car": [[0, 45], [350, 360]],
  "green-tree": [[120, 180]],
};
const MIN_CHROMA = 0.08;

interface Trace {
  steps: { id: string; ok: boolean; attempts: { error?: { stage: string } }[]; checkWarnings?: unknown[] }[];
}

// A closed two-point path is a line: it has no inside to fill.
const hasInside = (n: AnimaNode) =>
  n.type === "path" ? [{ closed: n.closed, points: n.points }, ...n.subpaths].some((c) => c.closed && c.points.length > 2) : n.type !== "group" && n.type !== "text" && n.type !== "image";
const fillOf = (n: AnimaNode) => (n.type === "group" || n.type === "text" || n.type === "image" ? undefined : n.fill);

function subtree(doc: AnimaDocument, id: string, out = new Set<string>()): Set<string> {
  out.add(id);
  const node = doc.nodes[id];
  if (node?.type === "group") node.children.forEach((c) => subtree(doc, c, out));
  return out;
}

function inHue(color: string, ranges: [number, number][]): boolean {
  if (!isColor(color) || parseColor(color).a === 0) return false;
  const { c, h } = toOklch(color);
  return c >= MIN_CHROMA && ranges.some(([lo, hi]) => h >= lo && h < hi);
}

function score(doc: AnimaDocument, step: string) {
  const frame = evaluateFrame(doc, 0);
  const closed = drawnNodes(frame).map((d) => d.node).filter(hasInside);
  const filled = closed.filter((n) => paintShows(fillOf(n)!));
  const subject = new Set<string>();
  for (const n of Object.values(frame.nodes)) if (SUBJECT[step]!.test(n.name)) subtree(frame, n.id, subject);
  const hue = HUE[step];
  return {
    closed: closed.length,
    filled: filled.length,
    subject: subject.size ? (filled.some((n) => subject.has(n.id)) ? "filled" : "outline only") : "not found",
    colour: hue ? filled.some((n) => paintColors(fillOf(n)!).some((c) => inHue(c, hue))) : undefined,
  };
}

const arm = resolve(process.argv[2] ?? ".");
const rows: string[] = [];
const total = { closed: 0, filled: 0, outline: 0, colour: 0, colourCases: 0, cases: 0, kept: 0, warned: 0, checkRollbacks: 0 };
for (const name of readdirSync(arm).sort()) {
  const tracePath = join(arm, name, "trace.json");
  if (!existsSync(tracePath)) continue;
  const step = (JSON.parse(readFileSync(tracePath, "utf8")) as Trace).steps[0];
  if (!step) continue;
  total.cases++;
  const rollbacks = step.attempts.filter((a) => a.error?.stage === "check").length;
  const warned = step.checkWarnings?.length ?? 0;
  total.checkRollbacks += rollbacks;
  const checks = `${step.attempts.length} attempt(s), ${rollbacks} check rollback(s)${warned ? `, kept with ${warned} warning(s)` : ""}`;
  const docPath = join(arm, name, `${step.id}.anima`);
  if (!step.ok || !existsSync(docPath)) {
    rows.push(`| ${name} | not applied | - | - | - | ${checks} |`);
    continue;
  }
  total.kept++;
  if (warned) total.warned++;
  const s = score(readDocument(docPath), step.id);
  total.closed += s.closed;
  total.filled += s.filled;
  if (s.subject === "outline only") total.outline++;
  if (s.colour !== undefined) {
    total.colourCases++;
    if (s.colour) total.colour++;
  }
  rows.push(`| ${name} | ${s.filled}/${s.closed} | ${s.colour === undefined ? "-" : s.colour ? "yes" : "no"} | ${s.subject} | ${checks} |`);
}
const head = ["| case | filled / closed shapes at t = 0 | requested colour as a fill | subject | scene checks |", "|---|---|---|---|---|"];
const sum = `| total | ${total.filled}/${total.closed} | ${total.colour}/${total.colourCases} | outline only ${total.outline} of ${total.kept} kept | ${total.kept}/${total.cases} kept, ${total.warned} with warnings, ${total.checkRollbacks} check rollbacks |`;
process.stdout.write([...head, ...rows, sum].join("\n") + "\n");
