import { describe, expect, it } from "vitest";
import { classify, type PaintClass, type Rule } from "./check.js";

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
  ])("%s under the %s rule is %s", (color, rule, expected) => {
    expect(classify(color, rule)).toBe(expected);
  });
});
