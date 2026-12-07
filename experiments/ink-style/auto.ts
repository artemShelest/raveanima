import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { drawnNodes, evaluateFrame, isClosedShape, isColor, paintColors, paintShows, parseColor, toOklch, type AnimaDocument, type AnimaNode } from "@raveanima/core";
import { readDocument } from "../../packages/headless/src/io.js";
import { ATTEMPT_CAUSES, attemptCause, SUBJECTS, type AttemptCause } from "./check.js";

// Usage and method: RESULTS.md#auto-mode.
const SUBJECT: Record<string, RegExp> = {
  "orange-cat": /cat/i,
  "red-car": /car/i,
  "green-tree": /tree/i,
  "cat-room": /cat/i,
  robot: SUBJECTS.robot.select,
  walker: SUBJECTS.walker.select,
};
// OKLCH hue ranges in degrees; a chroma below MIN_CHROMA is a grey, never a requested colour.
const HUE: Record<string, [number, number][]> = {
  "orange-cat": [[45, 90]],
  "red-car": [[0, 45], [350, 360]],
  "green-tree": [[120, 180]],
};
const MIN_CHROMA = 0.08;
const EXAMPLE_FILL = /#f2a541/i;

interface Attempt {
  latencyMs: number;
  error?: { stage: string; message: string };
}
interface Trace {
  startedAt: string;
  commit?: string;
  steps: { id: string; ok: boolean; attempts: Attempt[]; checkWarnings?: { check: string }[] }[];
}

const fillOf = (n: AnimaNode) => (n.type === "group" || n.type === "text" || n.type === "image" ? undefined : n.fill);
const fillable = (n: AnimaNode) => fillOf(n) !== undefined && isClosedShape(n);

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
  const closed = drawnNodes(frame).map((d) => d.node).filter(fillable);
  const isFilled = (n: AnimaNode) => paintShows(fillOf(n)!);
  const ids = new Set<string>();
  for (const n of Object.values(frame.nodes)) if (SUBJECT[step]!.test(n.name)) subtree(frame, n.id, ids);
  const subject = closed.filter((n) => ids.has(n.id));
  const hue = HUE[step];
  return {
    closed: closed.length,
    filled: closed.filter(isFilled).length,
    subject: ids.size ? { closed: subject.length, filled: subject.filter(isFilled).length } : undefined,
    colour: hue && ids.size ? subject.filter(isFilled).some((n) => paintColors(fillOf(n)!).some((c) => inHue(c, hue))) : undefined,
  };
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)] ?? 0;
const s1 = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

const arm = resolve(process.argv[2] ?? ".");
const rows: string[] = [];
const total = { closed: 0, filled: 0, subjectClosed: 0, subjectFilled: 0, outline: 0, notFound: 0, colour: 0, colourCases: 0, cases: 0, kept: 0, firstReply: 0, warned: 0, example: 0 };
const failed = new Map<AttemptCause, number>(ATTEMPT_CAUSES.map((c) => [c, 0]));
const other: string[] = [];
const warnings = new Map<string, number>();
const latencies: number[] = [];
const started: string[] = [];
const commits = new Set<string>();
for (const name of readdirSync(arm).sort()) {
  const tracePath = join(arm, name, "trace.json");
  if (!existsSync(tracePath)) continue;
  const trace = JSON.parse(readFileSync(tracePath, "utf8")) as Trace;
  const step = trace.steps[0];
  if (!step) continue;
  total.cases++;
  started.push(trace.startedAt);
  if (trace.commit) commits.add(trace.commit.slice(0, 7));
  latencies.push(...step.attempts.map((a) => a.latencyMs));
  const causes = step.attempts.flatMap((a) => (a.error ? [attemptCause(a.error)] : []));
  causes.forEach((c) => failed.set(c, failed.get(c)! + 1));
  step.attempts.forEach((a) => a.error && attemptCause(a.error) === "other" && other.push(`${name} attempt: ${a.error.stage}: ${a.error.message.slice(0, 160)}`));
  step.checkWarnings?.forEach((w) => warnings.set(w.check, (warnings.get(w.check) ?? 0) + 1));
  const warned = step.checkWarnings?.length ?? 0;
  const attempts = `${[...causes, step.ok ? "kept" : "unapplied"].join(", ")}${warned ? ` with ${warned} check warning(s)` : ""}`;
  const docPath = join(arm, name, `${step.id}.anima`);
  if (!step.ok || !existsSync(docPath)) {
    rows.push(`| ${name} | ${attempts} | - | - | - |`);
    continue;
  }
  total.kept++;
  if (!causes.length) total.firstReply++;
  if (warned) total.warned++;
  if (EXAMPLE_FILL.test(readFileSync(docPath, "utf8"))) total.example++;
  const s = score(readDocument(docPath), step.id);
  total.closed += s.closed;
  total.filled += s.filled;
  if (!s.subject) total.notFound++;
  else {
    total.subjectClosed += s.subject.closed;
    total.subjectFilled += s.subject.filled;
    if (!s.subject.filled) total.outline++;
  }
  if (s.colour !== undefined) {
    total.colourCases++;
    if (s.colour) total.colour++;
  }
  const subject = s.subject ? `${s.subject.filled}/${s.subject.closed}` : "not found";
  rows.push(`| ${name} | ${attempts} | ${s.filled}/${s.closed} | ${subject} | ${s.colour === undefined ? "-" : s.colour ? "yes" : "no"} |`);
}
const head = ["| case | attempts | filled / closed shapes at t = 0 | subject: filled / closed | requested colour as a subject fill |", "|---|---|---|---|---|"];
const sum = `| total | ${total.kept}/${total.cases} kept, ${total.firstReply} on the first reply | ${total.filled}/${total.closed} | ${total.subjectFilled}/${total.subjectClosed}; outline only ${total.outline}, not found ${total.notFound} | ${total.colour}/${total.colourCases} |`;
const sorted = [...started].sort();
const notes = [
  `Failed attempts: ${ATTEMPT_CAUSES.map((c) => `${c} ${failed.get(c)}`).join(", ")}.`,
  ...other.map((o) => `- other: ${o}`),
  `Kept with check warnings: ${total.warned} (${[...warnings].map(([k, v]) => `${k} ${v}`).join(", ") || "none"}).`,
  `Kept documents containing ${EXAMPLE_FILL.source}: ${total.example}.`,
  `Model calls: ${latencies.length}, median ${s1(median(latencies))}, max ${s1(Math.max(...latencies))}, total ${Math.round(latencies.reduce((a, b) => a + b, 0) / 1000)} s.`,
  `Runs started ${sorted[0]} to ${sorted.at(-1)}, source ${[...commits].join(", ")}.`,
];
process.stdout.write([...head, ...rows, sum, "", ...notes].join("\n") + "\n");
