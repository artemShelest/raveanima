import { describe, expect, it } from "vitest";
import { inkPalette, type InkMode } from "@raveanima/core";
import { styleContract } from "../src/index.js";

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
