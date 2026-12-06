import { describe, expect, it } from "vitest";
import { createDocument, createEditor, type Editor } from "@raveanima/core";
import { checkDocument, classify, type IssueKind, type Mode, type PaintClass, type Rule } from "./check.js";

describe("classify", () => {
  it.each<[string, Rule, PaintClass]>([
    ["#202020", "exact", "ink"],
    ["#B0B0B0", "exact", "neutral"],
    ["#913629cc", "exact", "accent"],
    ["#000000", "exact", "other"],
    ["#c44b36", "exact", "other"],
    ["#000000", "tolerant", "ink"],
    ["#1a1a2e", "tolerant", "ink"],
    ["#d9d9d9", "tolerant", "neutral"],
    ["#f5f5f5", "tolerant", "paper"],
    ["#e07a5f", "tolerant", "accent"],
    ["#6b2a1f", "tolerant", "accent"],
    ["#ff3b2e", "tolerant", "other"],
    ["#8b4513", "tolerant", "other"],
    ["#2c3e50", "tolerant", "other"],
    ["terracotta", "tolerant", "other"],
  ])("%s under the %s rule is %s", (color, rule, expected) => {
    expect(classify(color, rule)).toBe(expected);
  });
});

const INK = { paint: "#202020", width: 3 };

function rect(ed: Editor, fill: string | null, stroke: object | null = INK, extra: object = {}): string {
  return (ed.execute("node.add", { type: "rect", props: { width: 40, height: 40, transform: { x: 100, y: 100 }, fill, stroke, ...extra } }) as { id: string }).id;
}

describe("checkDocument", () => {
  it.each<[string, Mode, (ed: Editor) => void, IssueKind[], string?]>([
    ["shaded and accented line art", "strokes-shades-accent", (ed) => [rect(ed, "#b0b0b0"), rect(ed, "#c44b35"), rect(ed, null)], []],
    ["an ink fill in strokes only", "strokes", (ed) => rect(ed, "#202020"), ["wrongRole"]],
    ["accent only on a stroke", "strokes-accent", (ed) => rect(ed, null, { paint: "#c44b35", width: 3 }), ["wrongRole", "noInk", "noAccent"]],
    [
      "an off-palette midpoint between two accent keys",
      "strokes-accent",
      (ed) => {
        const id = rect(ed, "#c44b35");
        ed.execute("anim.new", { loop: "none", duration: 2 });
        ed.execute("keyframe.set", { nodeId: id, prop: "fill.color", time: 0, value: "#c44b35" });
        ed.execute("keyframe.set", { nodeId: id, prop: "fill.color", time: 2, value: "#913629" });
      },
      ["offPalette"],
    ],
    [
      "an off-palette key drawn only after a cadence hold",
      "strokes",
      (ed) => {
        const id = rect(ed, null);
        ed.execute("style.set", { cadence: 3 });
        ed.execute("anim.new", { loop: "none", duration: 1 });
        ed.execute("keyframe.set", { nodeId: id, prop: "stroke.paint.color", time: 0, value: "#202020" });
        ed.execute("keyframe.set", { nodeId: id, prop: "stroke.paint.color", time: 0.1, value: "#ff0000" });
      },
      ["offPalette"],
    ],
    [
      "ink tone rendering exact ink as black",
      "strokes",
      (ed) => {
        rect(ed, null);
        ed.execute("style.set", { tone: "ink" });
      },
      ["offPalette"],
    ],
    ["a red artboard", "strokes", (ed) => [rect(ed, null), ed.execute("doc.setProps", { background: "#ff0000" })], ["background"]],
    ["a hidden off-palette node", "strokes", (ed) => [rect(ed, null), rect(ed, "#ff0000", null, { visible: false })], []],
    [
      "a key time written in milliseconds",
      "strokes",
      (ed) => {
        const id = rect(ed, null);
        ed.execute("anim.new", { loop: "none", duration: 1 });
        ed.execute("keyframe.set", { nodeId: id, prop: "stroke.paint.color", time: 0, value: "#202020" });
        ed.execute("keyframe.set", { nodeId: id, prop: "stroke.paint.color", time: 20000, value: "#ff0000" });
      },
      ["offPalette"],
      "framesCapped",
    ],
  ])("%s", (_, mode, build, kinds, note) => {
    const ed = createEditor(createDocument({ width: 200, height: 200, background: "#ffffff", fps: 24 }));
    build(ed);
    const check = checkDocument(ed.doc, mode, "exact");
    expect([...new Set(check.issues.map((i) => i.kind))].sort()).toEqual([...kinds].sort());
    if (note) expect(check.notes.some((n) => n.startsWith(note))).toBe(true);
  });
});
