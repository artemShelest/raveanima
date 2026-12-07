import { describe, expect, it } from "vitest";
import { checkPaintRoles, createDocument, createEditor, inkPalette, type Editor, type InkMode, type PaintIssueKind } from "../src/index.js";

const INK = { paint: "#202020", width: 3 };

function rect(ed: Editor, fill: unknown, stroke: object | null = INK, extra: object = {}): string {
  return ed.execute<{ id: string }>("node.add", { type: "rect", props: { width: 40, height: 40, transform: { x: 100, y: 100 }, fill, stroke, ...extra } }).id;
}

function keyed(ed: Editor, id: string, prop: string, keys: [number, string][], duration = 2): void {
  ed.execute("anim.new", { loop: "none", duration });
  for (const [time, value] of keys) ed.execute("keyframe.set", { nodeId: id, prop, time, value });
}

describe("checkPaintRoles", () => {
  it.each<[string, InkMode, (ed: Editor) => unknown, PaintIssueKind[], { accent?: string; note?: string }?]>([
    ["shaded and accented line art", "strokes-shades-accent", (ed) => [rect(ed, "#b0b0b0"), rect(ed, "#913629"), rect(ed, null)], []],
    ["an ink fill in strokes only", "strokes", (ed) => rect(ed, "#202020"), ["wrongRole"]],
    ["accent only on a stroke", "strokes-accent", (ed) => rect(ed, null, { paint: "#c44b35", width: 3 }), ["wrongRole"]],
    ["a grey fill where only the accent fills", "strokes-accent", (ed) => rect(ed, "#b0b0b0"), ["offPalette"]],
    ["the default fill left on", "strokes-shades", (ed) => ed.execute("node.add", { type: "rect", props: { stroke: INK } }), ["defaultFill"]],
    ["a paper knockout on a closed stroked shape", "strokes", (ed) => rect(ed, "#ffffff"), []],
    ["a paper fill on an unstroked shape", "strokes", (ed) => rect(ed, "#ffffff", null), ["paperFill"]],
    ["a near-paper fill on a stroked shape", "strokes", (ed) => rect(ed, "#fafafa"), ["offPalette"]],
    ["a gradient of palette greys", "strokes-shades", (ed) => rect(ed, { type: "linear", from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stops: [{ offset: 0, color: "#b0b0b0" }, { offset: 1, color: "#707070" }] }), ["gradient"]],
    ["blur and half opacity", "strokes", (ed) => rect(ed, null, INK, { blur: 4, opacity: 0.5 }), ["effect", "alpha"]],
    ["an off-palette midpoint between two accent keys", "strokes-accent", (ed) => keyed(ed, rect(ed, "#c44b35"), "fill.color", [[0, "#c44b35"], [2, "#913629"]]), ["offPalette"]],
    [
      "an off-palette key drawn only after a cadence hold",
      "strokes",
      (ed) => {
        const id = rect(ed, null);
        ed.execute("style.set", { cadence: 3 });
        keyed(ed, id, "stroke.paint.color", [[0, "#202020"], [0.1, "#ff0000"]], 1);
      },
      ["offPalette"],
    ],
    ["ink tone rendering exact ink as black", "strokes", (ed) => [rect(ed, null), ed.execute("style.set", { tone: "ink" })], ["offPalette"]],
    ["a red artboard", "strokes", (ed) => [rect(ed, null), ed.execute("doc.setProps", { background: "#ff0000" })], ["background"]],
    ["a hidden off-palette node", "strokes", (ed) => [rect(ed, null), rect(ed, "#ff0000", null, { visible: false })], []],
    ["a fill on an open path", "strokes", (ed) => ed.execute("node.add", { type: "path", props: { points: [{ x: 0, y: 0 }, { x: 40, y: 0 }], closed: false, fill: "#ff0000", stroke: INK } }), [], { note: "fill on open path" }],
    ["a key time written in milliseconds", "strokes", (ed) => keyed(ed, rect(ed, null), "stroke.paint.color", [[0, "#202020"], [20000, "#ff0000"]], 1), ["offPalette"], { note: "framesCapped" }],
    ["a picked accent and its darker variant", "strokes-accent", (ed) => [rect(ed, "#3a6ea5"), rect(ed, inkPalette("#3a6ea5").accent[1])], [], { accent: "#3a6ea5" }],
    ["the default accent under a picked accent", "strokes-accent", (ed) => rect(ed, "#c44b35"), ["offPalette"], { accent: "#3a6ea5" }],
    ["the default fill colour picked as the accent", "strokes-accent", (ed) => rect(ed, "#ff3b2e"), [], { accent: "#ff3b2e" }],
  ])("%s", (_, mode, build, kinds, opts = {}) => {
    const ed = createEditor(createDocument({ width: 200, height: 200, background: "#ffffff", fps: 24 }));
    build(ed);
    const check = checkPaintRoles(ed.doc, mode, { accent: opts.accent });
    expect([...new Set(check.issues.map((i) => i.kind))].sort()).toEqual([...kinds].sort());
    if (opts.note) expect(check.notes.some((n) => n.startsWith(opts.note!))).toBe(true);
  });
});
