import { describe, expect, it } from "vitest";
import { clone, inkPalette, type Editor, type InkMode } from "@raveanima/core";
import { gapLines, inkGaps, styleContract, type InkGap } from "../src/index.js";
import { newEditor } from "./scene.js";

describe("styleContract", () => {
  it.each<[InkMode, string[], string[]]>([
    ["strokes", ["#202020", "Fills: none"], ["#b0b0b0", "#707070", "#3a6ea5"]],
    ["strokes-accent", ["#202020", "#3a6ea5", "#275179"], ["#b0b0b0", "#707070", "Fills: none"]],
    ["strokes-shades", ["#202020", "#b0b0b0", "#707070"], ["#3a6ea5", "Fills: none"]],
    ["strokes-shades-accent", ["#202020", "#b0b0b0", "#707070", "#3a6ea5", "#275179"], ["Fills: none"]],
  ])("%s with accent #3a6ea5 names exactly its swatches", (mode, present, absent) => {
    const text = styleContract(mode, inkPalette("#3a6ea5"));
    for (const s of present) expect(text).toContain(s);
    for (const s of absent) expect(text).not.toContain(s);
  });
});

describe("inkGaps", () => {
  const ink = { fill: null, stroke: { paint: "#202020", width: 3 } };
  const add = (ed: Editor, type: string, name: string, x: number, parent?: string, props: object = {}) =>
    ed.execute<{ id: string }>("node.add", { type, ...(parent ? { parent } : {}), props: { name, transform: { x, y: 150 }, ...(type === "rect" ? { width: 20, height: 20, ...ink } : type === "group" ? {} : ink), ...props } }).id;
  const path = (ed: Editor, contours: { x: number; y: number }[][]) => {
    const [main, ...subpaths] = contours.map((points) => ({ points, closed: false }));
    return add(ed, "path", "Line", 0, undefined, { transform: { x: 0, y: 0 }, points: main!.points, closed: false, subpaths });
  };
  const scene = () => {
    const ed = newEditor();
    const ids = {
      sun: add(ed, "rect", "Sun", 200),
      bike: add(ed, "group", "Bike", -500),
      window: add(ed, "group", "Window", 100, undefined, { clip: true }),
      turn: add(ed, "group", "Turn", 200, undefined, { transform: { x: 200, y: 150, rotation: 45 } }),
    };
    add(ed, "rect", "Frame", 0, ids.bike);
    add(ed, "rect", "Mask", 0, ids.window);
    add(ed, "rect", "Dial", 0, ids.turn);
    return { ed, ids };
  };
  type Ids = ReturnType<typeof scene>["ids"];
  const panCamera = (ed: Editor) => {
    const cam = ed.execute<{ id: string }>("camera.setup", {}).id;
    ed.execute("node.update", { id: cam, props: { transform: { x: -800 } } });
  };

  it.each<[string, (ed: Editor, ids: Ids) => unknown, InkGap["kind"] | null, RegExp?, ((ed: Editor) => void)?]>([
    ["empty text", (ed) => add(ed, "text", "Label", 200, undefined, { text: "" }), "empty", /"Label" at the root: its text is blank/],
    ["whitespace text", (ed) => add(ed, "text", "Label", 200, undefined, { text: "  \n" }), "empty", /its text is blank/],
    ["a fully trimmed path", (ed) => add(ed, "rect", "Cut", 200, undefined, { trimStart: 0.4, trimEnd: 0.4 }), "empty", /its trim window leaves nothing/],
    ["a zero ancestor scale", (ed) => add(ed, "rect", "Flat", 0, add(ed, "group", "Squash", 200, undefined, { transform: { x: 200, y: 150, scaleY: 0 } })), "empty", /"Squash" at the root: nothing inside it draws \(a zero scale/],
    ["an empty group", (ed) => add(ed, "group", "Robot", 200), "empty", /an empty group draws nothing/],
    ["a single-point path", (ed) => path(ed, [[{ x: 200, y: 150 }]]), "empty", /its path is a single point/],
    ["a valid open line", (ed) => path(ed, [[{ x: 100, y: 150 }, { x: 300, y: 150 }]]), null],
    ["a valid subpath after a lone point", (ed) => path(ed, [[{ x: 200, y: 150 }], [{ x: 100, y: 100 }, { x: 300, y: 100 }]]), null],
    ["a group wrapping existing drawing", (ed, ids) => ed.execute("node.group", { ids: [ids.sun], name: "Sky" }), null],
    ["a stroke crossing the artboard edge", (ed) => add(ed, "rect", "Edge", -11.5), null],
    ["an edit-only plan, even one moving the Sun off-frame", (ed, ids) => ed.execute("node.update", { id: ids.sun, props: { transform: { x: -500 } } }), null],
    ["a deliberate off-camera addition", (ed) => add(ed, "rect", "Lamp", 200, ed.doc.camera), null, undefined, panCamera],
    ["a root-level hidden node is hidden, not outside", (ed) => add(ed, "rect", "Ghost", 200, undefined, { visible: false }), "unseen", /"Ghost" at the root: they are hidden/],
    [
      "a brief appearance between samples",
      (ed) => {
        ed.execute("anim.new", { duration: 2 });
        const id = add(ed, "rect", "Comet", -500);
        [[0, -500], [0.2, 200], [0.4, -500]].forEach(([time, value]) => ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time, value }));
      },
      "unseen",
      /"Comet" at the root: they lie outside the 400x300 artboard at every sample/,
    ],
    ["a leaf under an off-frame group keeps that parent", (ed, ids) => add(ed, "rect", "Bell", 0, ids.bike), "unseen", /"Bell" under (n\d+) "Bike": .*and so does \1 "Bike".*keep them under it/],
    ["a leaf outside its clip mask's box", (ed, ids) => add(ed, "rect", "Pane", 50, ids.window), "unseen", /"Pane" under n\d+ "Window": .*clip mask boxes they sit in/],
    [
      "cumulative clipping by two masks that each overlap it",
      (ed, ids) => {
        const inner = add(ed, "group", "Inner", 0, ids.window, { clip: true, transform: { x: 0, y: 0 } });
        add(ed, "rect", "Mask2", 35, inner, { transform: { x: 35, y: 0 } });
        add(ed, "rect", "Pane", 0, inner, { width: 40, transform: { x: 17.5, y: 0 } });
      },
      "unseen",
      /"Inner" under n\d+ "Window": .*clip mask boxes they sit in/,
    ],
    ["a leaf off a rotated parent gets all four corners", (ed, ids) => add(ed, "rect", "Hand", 0, ids.turn, { transform: { x: 1000, y: 0 } }), "unseen", /keep them under n\d+ "Turn".*artboard spans x -247\.\.247, y -247\.\.247 in its local/i],
  ])("%s", (_, plan, kind, message, prep) => {
    const { ed, ids } = scene();
    prep?.(ed);
    const before = clone(ed.doc);
    plan(ed, ids);
    const gaps = inkGaps(before, ed.doc);
    expect(gaps.map((g) => g.kind)).toEqual(kind ? [kind] : []);
    if (message) expect(gapLines(gaps[0]!, ed.doc, new Map())).toMatch(message);
  });
});
