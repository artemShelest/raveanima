import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sceneSampleTimes, shownBox } from "@raveanima/agent";
import { drawnNodes, evaluateFrame, type AnimaDocument } from "@raveanima/core";
import { readDocument } from "../../packages/headless/src/io.js";

// Usage: npx tsx experiments/ink-style/framing.ts <out dir>. Per case: at how many scene-check sample times the
// subject (initial) and each node the follow-up added (with its descendants) show in the artboard, camera applied
// (no camera exemption), each drawn leaf judged by shownBox (packages/agent/src/ink-gaps.ts). A document without an
// active animation has one sample, so the denominator shows it.

function inFrame(doc: AnimaDocument, ids: ReadonlySet<string>): string {
  const times = sceneSampleTimes(doc);
  const shown = times.filter((t) => {
    const f = evaluateFrame(doc, t);
    return drawnNodes(f).some(({ node: n }) => ids.has(n.id) && n.type !== "group" && !!shownBox(f, n));
  });
  return `${shown.length}/${times.length}`;
}

function subtree(doc: AnimaDocument, id: string): Set<string> {
  const out = new Set<string>();
  const visit = (n: string) => {
    out.add(n);
    const node = doc.nodes[n];
    if (node?.type === "group") node.children.forEach(visit);
  };
  visit(id);
  return out;
}

function cameraKeys(doc: AnimaDocument): string {
  if (!doc.camera) return "no camera";
  const anim = doc.animations.find((a) => a.id === doc.activeAnimation);
  const track = anim?.tracks.find((t) => t.nodeId === doc.camera && t.prop === "transform.x");
  return track ? track.keys.map((k) => `${k.time}s ${String(k.value)}`).join(", ") : `not keyed (x ${doc.nodes[doc.camera]!.transform.x})`;
}

const out = resolve(process.argv[2] ?? ".");
const rows: string[] = [];
for (const name of readdirSync(out).sort()) {
  const dir = join(out, name);
  if (!existsSync(join(dir, "case.json")) || !existsSync(join(dir, "initial.anima"))) continue;
  const c = JSON.parse(readFileSync(join(dir, "case.json"), "utf8")) as { selected?: { id: string; name: string; fallback?: true } };
  const initial = readDocument(join(dir, "initial.anima"));
  const subject = c.selected ? inFrame(initial, subtree(initial, c.selected.id)) : "-";
  let detail = "not run";
  if (existsSync(join(dir, "followup.anima"))) {
    const follow = readDocument(join(dir, "followup.anima"));
    const added = new Set(Object.keys(follow.nodes).filter((id) => !initial.nodes[id]));
    const roots = [...added].filter((id) => !added.has(follow.nodes[id]!.parent ?? ""));
    detail = roots.length ? roots.map((id) => `${JSON.stringify(follow.nodes[id]!.name)} ${inFrame(follow, subtree(follow, id))}`).join(", ") : "no node added";
  }
  const who = c.selected ? `${c.selected.id} ${JSON.stringify(c.selected.name)}${c.selected.fallback ? " (fallback)" : ""}` : "-";
  rows.push(`| ${name} | ${who} | ${subject} | ${detail} | ${cameraKeys(initial)} |`);
}
const head = ["| case | subject | subject in frame (initial) | follow-up additions in frame, per added node | camera x keys (initial) |", "|---|---|---|---|---|"];
process.stdout.write([...head, ...rows].join("\n") + "\n");
