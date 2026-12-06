import { describe, expect, it } from "vitest";
import { clone, inkPalette, type Editor, type InkMode } from "@raveanima/core";
import { gapLines, inkGaps, styleContract } from "../src/index.js";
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
  const add = (ed: Editor, type: string, name: string, x: number, parent?: string, props: object = {}) =>
    ed.execute<{ id: string }>("node.add", { type, ...(parent ? { parent } : {}), props: { name, transform: { x, y: 150 }, ...(type === "group" ? {} : { width: 20, height: 20, fill: null, stroke: { paint: "#202020", width: 3 } }), ...props } }).id;
  const scene = () => {
    const ed = newEditor();
    const ids = { sun: add(ed, "rect", "Sun", 200), bike: add(ed, "group", "Bike", -500), window: add(ed, "group", "Window", 100, undefined, { clip: true }) };
    add(ed, "rect", "Frame", 0, ids.bike);
    add(ed, "rect", "Mask", 0, ids.window);
    return { ed, ids };
  };
  type Ids = ReturnType<typeof scene>["ids"];

  it.each<[string, (ed: Editor, ids: Ids) => unknown, RegExp | null]>([
    ["a new group wrapping existing visible nodes is no gap", (ed, ids) => ed.execute("node.group", { ids: [ids.sun], name: "Sky" }), null],
    ["a leaf under an off-frame group names the parent", (ed, ids) => add(ed, "rect", "Bell", 0, ids.bike), /"Bell" under (n\d+) "Bike": \1 "Bike" lies outside the artboard at every sample/],
    ["a leaf outside its clip mask's box is unseen", (ed, ids) => add(ed, "rect", "Pane", 150, ids.window), /"Pane" under n\d+ "Window": they are clipped away/],
  ])("%s", (_, plan, message) => {
    const { ed, ids } = scene();
    const before = clone(ed.doc);
    plan(ed, ids);
    const gaps = inkGaps(before, ed.doc);
    if (!message) return expect(gaps).toEqual([]);
    expect(gaps.map((g) => g.kind)).toEqual(["unseen"]);
    expect(gapLines(gaps[0]!, ed.doc, new Map())).toMatch(message);
  });
});
