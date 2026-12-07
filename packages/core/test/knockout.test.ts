import { describe, expect, it } from "vitest";
import { createDocument, createEditor, type Editor } from "../src/index.js";

const INK = { paint: "#202020", width: 3 };

const add = (ed: Editor, type: string, props: object, parent?: string): string =>
  ed.execute<{ id: string }>("node.add", { type, ...(parent ? { parent } : {}), props: { stroke: INK, fill: null, ...props } }).id;
const group = (ed: Editor, name: string) => ed.execute<{ id: string }>("node.add", { type: "group", props: { name } }).id;
// A vertical building edge at x 100, from y 0 to 200.
const edge = (ed: Editor, parent?: string) => add(ed, "path", { name: "Edge", points: [{ x: 100, y: 0 }, { x: 100, y: 200 }], closed: false }, parent);
const wheel = (ed: Editor, props: object = {}, parent?: string) => add(ed, "ellipse", { name: "Wheel", width: 60, height: 60, transform: { x: 100, y: 100 }, ...props }, parent);
const clip = (ed: Editor, mask: object) => {
  const group = ed.execute<{ id: string }>("node.group", { ids: [add(ed, "rect", { name: "Mask", visible: false, ...mask }), edge(ed)] }).id;
  ed.execute("node.update", { id: group, props: { clip: true } });
};
const fade = (ed: Editor, nodeId: string) => {
  ed.execute("anim.new", { name: "Clip" });
  for (const time of [0, 1]) ed.execute("keyframe.set", { nodeId, prop: "opacity", time, value: 1 - time / 2 });
};

describe("style.knockout", () => {
  it.each<[string, (ed: Editor) => void, string[]]>([
    ["an unfilled wheel over another object's line", (ed) => [edge(ed, group(ed, "Building")), wheel(ed, {}, group(ed, "Bicycle"))], ["Wheel"]],
    ["a filled wheel", (ed) => [edge(ed), wheel(ed, { fill: "#b0b0b0" })], []],
    ["an open path around the line", (ed) => [edge(ed), add(ed, "path", { name: "Arc", points: [{ x: 70, y: 70 }, { x: 130, y: 70 }, { x: 130, y: 130 }], closed: false })], []],
    ["a wheel over nothing", (ed) => wheel(ed, { transform: { x: 300, y: 100 } }), []],
    ["a line grazing the wheel's rim, under its stroke", (ed) => [add(ed, "path", { name: "Curb", points: [{ x: 0, y: 128 }, { x: 200, y: 128 }], closed: false }), wheel(ed)], []],
    [
      "a frame around a wheel of its own object",
      (ed) => {
        edge(ed);
        const bike = group(ed, "Bicycle");
        wheel(ed, { transform: { x: 160, y: 100 } }, bike);
        add(ed, "rect", { name: "Frame", width: 120, height: 60, transform: { x: 120, y: 100 } }, bike);
      },
      [],
    ],
    ["a line that paints nothing", (ed) => [ed.execute("node.update", { id: edge(ed), props: { stroke: null } }), wheel(ed)], []],
    ["a line clipped away inside the wheel", (ed) => [clip(ed, { width: 200, height: 40, transform: { x: 100, y: 20 } }), wheel(ed)], []],
    ["a line in a trimmed mask, which clips by its whole outline", (ed) => [clip(ed, { width: 400, height: 300, transform: { x: 200, y: 150 }, trimEnd: 0.1 }), wheel(ed)], ["Wheel"]],
    ["a line billions of units long behind the wheel", (ed) => [add(ed, "path", { name: "Horizon", points: [{ x: -1e9, y: 100 }, { x: 1e9, y: 100 }], closed: false }), wheel(ed)], ["Wheel"]],
    ["a wheel with an opacity track", (ed) => [edge(ed), fade(ed, wheel(ed))], []],
    ["a wheel in a group with an opacity track", (ed) => {
        edge(ed);
        const bike = group(ed, "Bicycle");
        fade(ed, bike);
        wheel(ed, {}, bike);
      }, []],
    ["a locked wheel", (ed) => [edge(ed), wheel(ed, { locked: true })], []],
  ])("%s", (_, build, knocked) => {
    const ed = createEditor(createDocument({ width: 400, height: 300, background: "#ffffff" }));
    build(ed);
    const history = ed.execute("history.list");
    const { ids } = ed.execute<{ ids: string[] }>("style.knockout", {});
    expect(ids.map((id) => ed.doc.nodes[id]!.name)).toEqual(knocked);
    for (const id of ids) expect(ed.doc.nodes[id]!.fill).toEqual({ type: "solid", color: "#ffffff" });
    if (!ids.length) expect(ed.execute("history.list")).toEqual(history);
  });
});
