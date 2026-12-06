import { describe, expect, it } from "vitest";
import { createDocument, createEditor, type Editor, type InkMode, type PaintIssue } from "@raveanima/core";
import { AUTO, INK_PREF_KEY, inkPrefs, paintIssueLines, type InkPref } from "../src/ink-pref";

const styled: InkPref = { style: "strokes-accent", accent: "#2a6fdb" };
const strokes: InkPref = { style: "strokes", accent: AUTO.accent };

function setup() {
  const items = new Map<string, string>([
    [INK_PREF_KEY + "/a.anima", JSON.stringify(styled)],
    [INK_PREF_KEY + "/junk.anima", "{not json"],
  ]);
  const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) };
  const ed = createEditor(createDocument({ name: "t" }));
  return { ed, items, reopen: () => inkPrefs(createEditor(), () => storage), prefs: inkPrefs(ed, () => storage) };
}

type Prefs = ReturnType<typeof inkPrefs>;

describe("ink style preference", () => {
  it.each<[string, (p: Prefs, ed: Editor, reopen: () => Prefs) => InkPref, InkPref]>([
    ["an old project is Auto", (p) => p.get("/old.anima"), AUTO],
    ["a saved project restores its style and accent", (p) => p.get("/a.anima"), styled],
    ["a corrupt entry is Auto", (p) => p.get("/junk.anima"), AUTO],
    [
      "an unsaved choice follows the document to its first path, across a reload",
      (p, _, reopen) => {
        p.set(null, strokes);
        p.get("/new.anima");
        return reopen().get("/new.anima");
      },
      strokes,
    ],
    [
      "a first save over a stored path keeps the current choice",
      (p, ed, reopen) => {
        ed.execute("doc.new", { name: "n" });
        p.get(null);
        expect(p.get("/a.anima")).toEqual(AUTO);
        return reopen().get("/a.anima");
      },
      AUTO,
    ],
    [
      "Save As onto a stored path keeps the current choice",
      (p, _, reopen) => {
        p.set("/b.anima", strokes);
        p.get("/a.anima");
        return reopen().get("/a.anima");
      },
      strokes,
    ],
    [
      "a path without a folder is kept in memory only",
      (p, _, reopen) => {
        p.set("a.anima", strokes);
        expect(p.get("a.anima")).toEqual(strokes);
        return reopen().get("a.anima");
      },
      AUTO,
    ],
    [
      "a new document is Auto",
      (p, ed) => {
        p.set(null, strokes);
        ed.execute("doc.new", { name: "n" });
        return p.get(null);
      },
      AUTO,
    ],
    [
      "opening an old project after a styled one is Auto",
      (p, ed) => {
        p.get("/a.anima");
        ed.execute("doc.load", { document: createDocument({ name: "old" }) });
        return p.get("/old.anima");
      },
      AUTO,
    ],
  ])("%s", (_, act, expected) => {
    const { ed, prefs, reopen } = setup();
    expect(act(prefs, ed, reopen)).toEqual(expected);
  });

  it("opening projects writes nothing", () => {
    const { ed, items, prefs } = setup();
    for (const path of ["/old.anima", "/a.anima", "/junk.anima"]) {
      ed.execute("doc.load", { document: createDocument({ name: path }) });
      prefs.get(path);
    }
    expect([...items.keys()]).toEqual([INK_PREF_KEY + "/a.anima", INK_PREF_KEY + "/junk.anima"]);
  });
});

const issue = (name: string, role: PaintIssue["role"], paint: string, at = "t=0"): PaintIssue => ({ kind: "offPalette", nodeId: name === "artboard" ? null : "n1", name, role, paint, at });

describe("paintIssueLines", () => {
  it.each<[InkMode, PaintIssue, string]>([
    ["strokes-accent", issue("Body", "fill", "#33aa55"), "Body: fill #33aa55; allowed #2a6fdb, #1752a2 or none"],
    ["strokes", issue("Body", "fill", "#646464", "t=0, rendered in tone mono"), "Body: fill #646464 as the tone draws it; allowed none"],
    ["strokes", issue("Line", "stroke", "#707070"), "Line: stroke #707070; allowed #202020 or none"],
    ["strokes", issue("Title", "text", "#707070"), "Title: text #707070; allowed #202020"],
    ["strokes", issue("artboard", "background", "#000000"), "artboard: background #000000; allowed #ffffff"],
    ["strokes", issue("Body", "effect", "blur 4"), "Body: blur 4; not allowed"],
    ["strokes", issue("Body", "opacity", "opacity 0.5"), "Body: opacity 0.5; allowed 1"],
  ])("%s, case %#", (mode, i, line) => {
    expect(paintIssueLines([i], mode, styled.accent)).toEqual([line]);
  });

  it("lists 4 issues and counts the rest", () => {
    const lines = paintIssueLines(Array.from({ length: 7 }, (_, k) => issue(`Tile ${k}`, "fill", "#33aa55")), "strokes", styled.accent);
    expect(lines).toHaveLength(5);
    expect(lines.at(-1)).toBe("and 3 more");
  });
});
