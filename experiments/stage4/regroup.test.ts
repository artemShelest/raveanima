import { describe, expect, it } from "vitest";
import { clone, createEditor } from "@raveanima/core";
import { applyRecognition } from "./gate.js";
import { translate } from "./regroup.js";
import { leafOrder, overlappingPairs, recognitionSheet } from "./sheet.js";

describe("translate", () => {
  it("reuses an imported group that already holds a child part, keeping its draw order", () => {
    const ed = createEditor();
    ed.execute("doc.new", { name: "head", width: 200, height: 200, background: "#ffffff" });
    const ellipse = (size: number, fill: string) => ed.execute<{ id: string }>("node.add", { type: "ellipse", props: { width: size, height: size, fill, transform: { x: 100, y: 100 } }, select: false }).id;
    const [base, eye, lid] = [ellipse(120, "#f29a3f"), ellipse(40, "#2b2118"), ellipse(44, "#d97a26")];
    const head = ed.execute<{ id: string }>("node.group", { ids: [base, eye, lid], name: "head" }).id;
    const doc = clone(ed.doc);
    const sheet = recognitionSheet(doc);
    const label = (id: string) => sheet.leaves.find((l) => l.id === id)!.label;
    const pivot = { x: 100, y: 100 };
    const mapping = {
      parts: [
        { name: "head", members: [label(base), label(lid)], parent: "", pivot, note: "" },
        { name: "eye", members: [label(eye)], parent: "head", pivot, note: "" },
      ],
      flags: [],
    };
    const overlaps = overlappingPairs(doc);
    const t = translate(doc, mapping, sheet.leaves, overlaps);
    expect(t.rejections.filter((r) => r.what === "part")).toEqual([]);
    expect(t.parts.find((p) => p.name === "head")?.node).toBe(head);
    expect(applyRecognition(ed, t.plan, overlaps).ok).toBe(true);
    expect(leafOrder(ed.doc)).toEqual(leafOrder(doc));
  });
});
