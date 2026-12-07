import { describe, expect, it } from "vitest";
import { applyPlan, type Plan } from "@raveanima/agent";
import { createDocument, createEditor, type Editor } from "@raveanima/core";
import { attemptCause, checkDocument, classify, type AttemptCause, type IssueKind, type Mode, type PaintClass, type Rule } from "./check.js";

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

function rect(ed: Editor, fill: string | null, stroke: object | null = INK): string {
  return (ed.execute("node.add", { type: "rect", props: { width: 40, height: 40, transform: { x: 100, y: 100 }, fill, stroke } }) as { id: string }).id;
}

// The paint-role rows are in packages/core/test/paint-roles.test.ts; these add the structure checks.
describe("checkDocument", () => {
  it.each<[string, Mode, (ed: Editor) => void, IssueKind[]]>([
    ["shaded and accented line art", "strokes-shades-accent", (ed) => [rect(ed, "#b0b0b0"), rect(ed, "#c44b35"), rect(ed, null)], []],
    ["accent only on a stroke", "strokes-accent", (ed) => rect(ed, null, { paint: "#c44b35", width: 3 }), ["wrongRole", "noInk", "noAccent"]],
  ])("%s", (_, mode, build, kinds) => {
    const ed = createEditor(createDocument({ width: 200, height: 200, background: "#ffffff", fps: 24 }));
    build(ed);
    const check = checkDocument(ed.doc, mode, "exact");
    expect([...new Set(check.issues.map((i) => i.kind))].sort()).toEqual([...kinds].sort());
  });
});

describe("attemptCause", () => {
  type Step = Plan["steps"][number];
  const rect: Step = { command: "node.add", ref: "r", params: { type: "rect", props: { width: 10, height: 10 } } };
  const add = (params: Step["params"]): Step => ({ command: "node.add", ref: undefined, params });
  it.each<[string, Step[], AttemptCause]>([
    ["non-group parent", [rect, add({ type: "ellipse", parent: "$r", props: {} })], "child under a shape"],
    ["parent inside props", [rect, add({ type: "ellipse", props: { parent: "$r" } })], "parent or children in props"],
    ["children inside props", [add({ type: "group", props: { children: [] } })], "parent or children in props"],
    ["unknown ref", [{ command: "node.update", ref: undefined, params: { id: "$cam", props: {} } }], "unknown ref"],
    ["schema params", [add({ type: "text", props: { text: "Hi", fontWeight: "bold" } })], "params"],
  ])("buckets the editor's %s error", (_, steps, cause) => {
    const { error } = applyPlan(createEditor(createDocument({ width: 100, height: 100 })), { steps }, "t");
    expect(attemptCause(error!)).toBe(cause);
  });
});
