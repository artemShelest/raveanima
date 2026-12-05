import { clone, type Editor } from "@raveanima/core";
import { describe, expect, it } from "vitest";
import { expandScope, scopeViolations } from "../src/index.js";
import { newEditor } from "./scene.js";

type Ids = Record<"a" | "b" | "c" | "s" | "g" | "x" | "y", string>;

const scene = () => {
  const ed = newEditor();
  const add = (name: string) => (ed.execute("node.add", { type: "rect", props: { name } }) as { id: string }).id;
  const [a, b, c, s, x, y] = ["A", "B", "C", "S", "X", "Y"].map(add) as [string, string, string, string, string, string];
  const g = (ed.execute("node.group", { ids: [x, y], name: "G" }) as { id: string }).id;
  ed.execute("anim.new", { duration: 2 });
  ed.execute("keyframe.set", { nodeId: a, prop: "transform.x", time: 0, value: 0 });
  ed.execute("keyframe.set", { nodeId: a, prop: "transform.x", time: 1, value: 50 });
  return { ed, ids: { a, b, c, s, g, x, y } as Ids };
};

describe("scopeViolations with only S in scope", () => {
  it.each([
    ["deleting one root node", (ed: Editor, i: Ids) => ed.execute("node.delete", { ids: [i.a] }), ["A"]],
    ["moving one root node to the top", (ed: Editor, i: Ids) => ed.execute("node.reparent", { id: i.b, parent: null }), ["B"]],
    ["moving a root node into a group", (ed: Editor, i: Ids) => ed.execute("node.reparent", { id: i.b, parent: i.g }), ["B"]],
    ["reordering a group's children", (ed: Editor, i: Ids) => ed.execute("node.reparent", { id: i.y, parent: i.g, index: 0 }), ["G"]],
    ["grouping out-of-scope nodes", (ed: Editor, i: Ids) => ed.execute("node.group", { ids: [i.b, i.c] }), ["B", "C"]],
    ["retiming the clip with scaleKeys", (ed: Editor) => ed.execute("anim.update", { duration: 4, scaleKeys: true }), ["A"]],
    ["deleting a track", (ed: Editor, i: Ids) => ed.execute("track.delete", { nodeId: i.a, prop: "transform.x" }), ["A"]],
    ["editing S and adding a node below everything", (ed: Editor, i: Ids) => {
      ed.execute("node.update", { id: i.s, props: { width: 60 } });
      ed.execute("node.add", { type: "rect", parent: null, index: 0 });
    }, []],
  ])("blames only the changed nodes for %s", (_, change, blamed) => {
    const { ed, ids } = scene();
    const before = clone(ed.doc);
    change(ed, ids);
    expect(scopeViolations(before, ed.doc, expandScope(before, [ids.s])).map((v) => v.name).sort()).toEqual(blamed);
  });
});
