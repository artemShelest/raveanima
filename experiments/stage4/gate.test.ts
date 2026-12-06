import { describe, expect, it } from "vitest";
import { clone, createEditor, type Editor } from "@raveanima/core";
import { applyRecognition, step } from "./gate.js";
import { overlappingPairs } from "./sheet.js";

// Back to front: a, b (overlaps a), group g (animated, holding c), d, then clip group k: mask m, hidden helper h,
// content inside the mask.
function scene(): { ed: Editor; ids: Record<"a" | "b" | "c" | "d" | "g" | "m" | "h", string> } {
  const ed = createEditor();
  ed.execute("doc.new", { name: "gate", width: 200, height: 200, background: "#ffffff" });
  const rect = (x: number, y: number, size = 40, visible = true) =>
    ed.execute<{ id: string }>("node.add", { type: "rect", props: { width: size, height: size, visible, fill: "#336699", transform: { x, y } }, select: false }).id;
  const a = rect(40, 40);
  const b = rect(60, 60);
  const c = rect(150, 40);
  const d = rect(150, 150);
  const g = ed.execute<{ id: string }>("node.group", { ids: [c] }).id;
  const [m, h] = [rect(40, 160), rect(40, 160, 20, false)];
  const k = ed.execute<{ id: string }>("node.group", { ids: [m, h, rect(40, 160, 10)] }).id;
  ed.execute("node.update", { id: k, props: { clip: true } });
  ed.execute("anim.new", { name: "move", loop: "none", duration: 1 });
  ed.execute("keyframe.set", { nodeId: g, prop: "transform.x", time: 1, value: 10 });
  return { ed, ids: { a, b, c, d, g, m, h } };
}

describe("applyRecognition", () => {
  it.each<[string, (ids: Record<string, string>) => ReturnType<typeof step>[], RegExp]>([
    ["a restack of overlapping nodes", (i) => [step("node.group", { ids: [i.a!, i.d!] })], /restacks overlapping nodes/],
    ["lifting a shape over an animated one it clears at rest", (i) => [step("node.group", { ids: [i.b!, i.d!] })], /restacks overlapping nodes/],
    ["a moved world transform", (i) => [step("node.update", { id: i.a!, props: { transform: { x: 45 } } })], /world transform changed/],
    ["a move out of an animated group", (i) => [step("node.reparent", { id: i.c!, parent: null, index: 2 })], /is animated/],
    ["deleting a group that still holds a shape", (i) => [step("node.delete", { ids: [i.g!] })], /shapes deleted/],
    ["grouping a clip mask", (i) => [step("node.group", { ids: [i.m!, i.h!] })], /would lose its mask/],
    ["an unsafe name", (i) => [step("node.update", { id: i.a!, props: { name: "constructor" } })], /not allowed/],
  ])("rejects %s and leaves document and history unchanged", (_, plan, reason) => {
    const { ed, ids } = scene();
    const doc = clone(ed.doc);
    const history = ed.history();
    const v = applyRecognition(ed, { steps: plan(ids) }, overlappingPairs(ed.doc));
    expect(v.ok).toBe(false);
    expect(v.error).toMatch(reason);
    expect(ed.doc).toEqual(doc);
    expect(ed.history()).toEqual(history);
  });
});
