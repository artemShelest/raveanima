import { describe, expect, it } from "vitest";
import { createDocument, createEditor, type Editor } from "@raveanima/core";
import { AUTO, INK_PREF_KEY, inkPrefs, type InkPref } from "../src/ink-pref";

const styled: InkPref = { style: "strokes-accent", accent: "#2a6fdb" };
const strokes: InkPref = { style: "strokes", accent: AUTO.accent };

function setup() {
  const items = new Map<string, string>([
    [INK_PREF_KEY + "/a.anima", JSON.stringify(styled)],
    [INK_PREF_KEY + "/junk.anima", "{not json"],
  ]);
  const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v) };
  const ed = createEditor(createDocument({ name: "t" }));
  return { ed, reopen: () => inkPrefs(createEditor(), () => storage), prefs: inkPrefs(ed, () => storage) };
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
});
