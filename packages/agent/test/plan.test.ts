import { describe, expect, it } from "vitest";
import { clone, createDocument, createEditor, evaluateFrame, nodeBounds } from "@raveanima/core";
import { applyPlan, CAMERA_EXAMPLE, inkGaps, parsePlan, PLAN_EXAMPLE, PlanError, sceneIssues } from "../src/index.js";
import { newEditor, rect, snapshot } from "./scene.js";

const plan = (...steps: object[]) => JSON.stringify({ steps });

function seeded() {
  const ed = newEditor();
  ed.execute("node.add", { type: "rect", props: { name: "Box" } });
  ed.execute("node.add", { type: "rect", props: { name: "Undone" } });
  ed.undo();
  return ed;
}

describe("applyPlan", () => {
  it.each([
    ["a step fails", plan(rect("A"), { command: "node.update", ref: "", params: { id: "missing", props: {} } }), undefined, "execute"],
    [
      "the accept hook rejects",
      plan(rect("A")),
      () => {
        throw new PlanError("check", "rejected");
      },
      "check",
    ],
  ])("restores doc, selection, undo and redo when %s", (_, raw, accept, stage) => {
    const ed = seeded();
    const before = snapshot(ed);
    const { error } = applyPlan(ed, parsePlan(raw), "k", accept);
    expect(error?.stage).toBe(stage);
    expect(snapshot(ed)).toEqual(before);
    ed.redo();
    expect(Object.values(ed.doc.nodes).map((n) => n.name)).toEqual(["Box", "Undone"]);
  });

  it.each([
    ["a command outside the allowlist", plan({ command: "doc.load", ref: "", params: {} }), /expected one of/],
    ["an image node", plan({ command: "node.add", ref: "", params: { type: "image", props: {} } }), /image nodes are not allowed/],
    ["an image source", plan({ command: "node.update", ref: "", params: { id: "n1", props: { src: "file:///etc/passwd" } } }), /"src" is not allowed/],
    ["a prototype property path", plan({ command: "keyframe.set", ref: "", params: { nodeId: "n1", prop: "constructor.prototype", time: 0, value: 1 } }), /"__proto__"/],
  ])("rejects %s", (_, raw, message) => {
    const ed = seeded();
    expect(() => {
      const { error } = applyPlan(ed, parsePlan(raw), "k");
      if (error) throw error;
    }).toThrow(message);
  });

  const artboard = () => createEditor(createDocument({ name: "t", width: 960, height: 540, background: "#fff", fps: 24 }));

  it("applies the system prompt's example as a drawing in frame", () => {
    const ed = artboard();
    const before = clone(ed.doc);
    expect(applyPlan(ed, parsePlan(PLAN_EXAMPLE), "k").error).toBeUndefined();
    expect(inkGaps(before, ed.doc)).toEqual([]);
    expect(sceneIssues(before, ed.doc)).toEqual([]);
  });

  it("applies the system prompt's camera example with the car where the prompt says", () => {
    const ed = artboard();
    const car = ed.execute<{ id: string }>("node.add", { type: "rect", props: { name: "Car", width: 160, height: 60, transform: { x: 680, y: 400 } } }).id;
    ed.execute("anim.new", { loop: "none", duration: 6 });
    expect(applyPlan(ed, parsePlan(CAMERA_EXAMPLE), "k").error).toBeUndefined();
    expect(nodeBounds(evaluateFrame(ed.doc, 0), car)).toMatchObject({ x: 600, width: 160 });
    expect(nodeBounds(evaluateFrame(ed.doc, 6), car)).toMatchObject({ x: 450, width: 160 });
  });
});
