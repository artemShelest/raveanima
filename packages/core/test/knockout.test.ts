import { describe, expect, it } from "vitest";
import { createDocument, createEditor, type Editor } from "../src/index.js";

const INK = { paint: "#202020", width: 3 };

const add = (ed: Editor, type: string, props: object, parent?: string): string =>
  ed.execute<{ id: string }>("node.add", { type, ...(parent ? { parent } : {}), props: { stroke: INK, fill: null, ...props } }).id;
const group = (ed: Editor, name: string) => ed.execute<{ id: string }>("node.add", { type: "group", props: { name } }).id;
// A vertical building edge at x 100, from y 0 to 200.
const edge = (ed: Editor, parent?: string) => add(ed, "path", { name: "Edge", points: [{ x: 100, y: 0 }, { x: 100, y: 200 }], closed: false }, parent);
const wheel = (ed: Editor, props: object = {}, parent?: string) => add(ed, "ellipse", { name: "Wheel", width: 60, height: 60, transform: { x: 100, y: 100 }, ...props }, parent);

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
  ])("%s", (_, build, knocked) => {
    const ed = createEditor(createDocument({ width: 400, height: 300, background: "#ffffff" }));
    build(ed);
    const { ids } = ed.execute<{ ids: string[] }>("style.knockout", {});
    expect(ids.map((id) => ed.doc.nodes[id]!.name)).toEqual(knocked);
    for (const id of ids) expect(ed.doc.nodes[id]!.fill).toEqual({ type: "solid", color: "#ffffff" });
  });
});
