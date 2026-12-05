import { clone } from "@raveanima/core";
import { expect, it } from "vitest";
import { sceneIssues } from "../src/index.js";
import { newEditor } from "./scene.js";

it("reports only the issues a change introduced", () => {
  const ed = newEditor();
  const add = (name: string, x: number) => (ed.execute("node.add", { type: "rect", props: { name, width: 20, height: 20, transform: { x, y: 150 } } }) as { id: string }).id;
  add("Old offstage", -500);
  const before = clone(ed.doc);
  add("New offstage", 900);
  const arm = add("Arm", 200);
  ed.execute("node.setPivot", { id: arm, originX: 300, originY: 0 });
  ed.execute("anim.new", { loop: "none", duration: 6 });
  ed.execute("keyframe.set", { nodeId: arm, prop: "transform.rotation", time: 0, value: 0 });
  ed.execute("keyframe.set", { nodeId: arm, prop: "transform.rotation", time: 1, value: 30 });
  expect(sceneIssues(before, ed.doc).map((i) => [i.check, i.name])).toEqual([
    ["off-canvas", "New offstage"],
    ["pivot-outside", "Arm"],
  ]);
});
