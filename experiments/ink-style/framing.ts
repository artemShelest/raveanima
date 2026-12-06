import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sceneSampleTimes } from "@raveanima/agent";
import { drawnNodes, evaluateFrame, nodeBounds, type AnimaDocument } from "@raveanima/core";
import { readDocument } from "../../packages/headless/src/io.js";

// Usage: npx tsx experiments/ink-style/framing.ts <out dir>. Per case: at how many scene-check sample times the
// subject (initial) and the follow-up's added nodes have a drawn node whose box overlaps the artboard, camera
// included (no camera exemption): the camera's framing as rendered, by boxes.
function inFrame(doc: AnimaDocument, ids: ReadonlySet<string>): string {
  const times = sceneSampleTimes(doc);
  const shown = times.filter((t) => {
    const f = evaluateFrame(doc, t);
    return drawnNodes(f).some(({ node }) => {
      if (!ids.has(node.id)) return false;
      const b = nodeBounds(f, node.id);
      return !!b && b.x < f.width && b.x + b.width > 0 && b.y < f.height && b.y + b.height > 0;
    });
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
    detail = added.size ? `${inFrame(follow, added)} (${[...added].map((id) => JSON.stringify(follow.nodes[id]!.name)).join(", ")})` : "no node added";
  }
  rows.push(`| ${name} | ${c.selected ? `${c.selected.id} ${JSON.stringify(c.selected.name)}${c.selected.fallback ? " (fallback)" : ""}` : "-"} | ${subject} | ${detail} |`);
}
process.stdout.write(["| case | subject | subject in frame (initial) | follow-up additions in frame |", "|---|---|---|---|", ...rows].join("\n") + "\n");
