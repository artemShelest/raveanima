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

it.each([
  ["a part framed out by a held close-up passes", { scaleX: 4, scaleY: 4 }, []],
  ["the camera carrying the whole scene off is reported", { x: 2000 }, ["Camera"]],
])("off-canvas with a camera: %s", (_, shot, expected) => {
  const ed = newEditor();
  ed.execute("node.add", { type: "rect", props: { name: "Corner", width: 20, height: 20, transform: { x: 20, y: 20 } } });
  ed.execute("node.add", { type: "rect", props: { name: "Centre", width: 20, height: 20, transform: { x: 200, y: 150 } } });
  const camera = (ed.execute("camera.setup") as { id: string }).id;
  const before = clone(ed.doc);
  ed.execute("anim.new", { loop: "none", duration: 6 });
  for (const [prop, value] of Object.entries(shot)) for (const time of [0, 6]) ed.execute("keyframe.set", { nodeId: camera, prop: `transform.${prop}`, time, value });
  expect(sceneIssues(before, ed.doc).map((i) => i.name)).toEqual(expected);
});

it("does not hold the camera's framing pivot to the pivot-inside-the-part rule", () => {
  const ed = newEditor();
  ed.execute("node.add", { type: "rect", props: { name: "Corner", width: 20, height: 20, transform: { x: 20, y: 20 } } });
  const camera = (ed.execute("camera.setup") as { id: string }).id;
  ed.execute("anim.new", { loop: "none", duration: 6 });
  const before = clone(ed.doc);
  for (const prop of ["scaleX", "scaleY"]) for (const [time, value] of [[0, 1], [6, 1.1]]) ed.execute("keyframe.set", { nodeId: camera, prop: `transform.${prop}`, time, value });
  expect(sceneIssues(before, ed.doc)).toEqual([]);
});
