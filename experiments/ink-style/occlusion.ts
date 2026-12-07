import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createEditor, type AnimaDocument } from "@raveanima/core";
import { readDocument, writeDocument } from "../../packages/headless/src/io.js";
import { checkDocument, type Mode } from "./check.js";

// Usage and method: RESULTS.md#occlusion. Writes <step>-knockout.anima next to each kept document.
const STEPS = ["initial", "followup"] as const;

const issueKinds = (doc: AnimaDocument, mode: Mode) => {
  const c = checkDocument(doc, mode, "exact");
  return c.pass ? "pass" : [...new Set(c.issues.map((i) => i.kind))].join("+");
};

const out = resolve(process.argv[2] ?? ".");
const rows: string[] = [];
for (const name of readdirSync(out).sort()) {
  const dir = join(out, name);
  if (!existsSync(join(dir, "case.json"))) continue;
  const { mode } = JSON.parse(readFileSync(join(dir, "case.json"), "utf8")) as { mode: Mode };
  for (const step of STEPS) {
    const file = join(dir, `${step}.anima`);
    if (!existsSync(file)) continue;
    const ed = createEditor(readDocument(file));
    const before = issueKinds(ed.doc, mode);
    const { ids } = ed.execute<{ ids: string[] }>("style.knockout", {});
    writeDocument(join(dir, `${step}-knockout.anima`), ed.doc);
    const names = ids.map((id) => ed.doc.nodes[id]!.name).join(", ");
    rows.push(`| ${name} | ${step} | ${ids.length}${ids.length ? `: ${names}` : ""} | ${before} | ${issueKinds(ed.doc, mode)} |`);
  }
}
const head = ["| case | step | knocked out | paint check before | after |", "|---|---|---|---|---|"];
process.stdout.write([...head, ...rows].join("\n") + "\n");
