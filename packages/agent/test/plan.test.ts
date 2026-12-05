import { describe, expect, it } from "vitest";
import { applyPlan, parsePlan, PlanError } from "../src/index.js";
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
});
