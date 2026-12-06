import { describe, expect, it } from "vitest";
import { createDocument, createEditor, type Editor } from "@raveanima/core";
import { sceneGuard } from "../src/sceneGuard";

const rect = { type: "rect", props: { name: "R", width: 10, height: 10 } };

function setup() {
  const ed = createEditor(createDocument({ name: "t", width: 400, height: 300, background: "#fff", fps: 30 }));
  ed.execute("anim.new", { name: "A", duration: 2 });
  const id = ed.execute<{ id: string }>("node.add", rect).id;
  ed.execute("node.update", { id, props: { opacity: 0.5 } });
  ed.undo();
  return { ed, id };
}

describe("sceneGuard", () => {
  it.each<[string, boolean, (ed: Editor, id: string) => unknown]>([
    ["a mutating command", true, (ed) => ed.execute("node.add", rect)],
    ["history.undo", true, (ed) => ed.execute("history.undo")],
    ["history.redo", true, (ed) => ed.execute("history.redo")],
    ["doc.load", true, (ed) => ed.execute("doc.load", { document: createDocument({ name: "other" }) })],
    ["a failed batch", true, (ed) => expect(() => ed.batch([{ command: "node.add", params: rect }, { command: "node.update", params: { id: "missing", props: {} } }])).toThrow()],
    ["select.set", false, (ed, id) => ed.execute("select.set", { ids: [id] })],
    ["time.set", false, (ed) => ed.execute("time.set", { time: 1 })],
  ])("armed, %s: stale %s", (_, stale, act) => {
    const { ed, id } = setup();
    let calls = 0;
    const guard = sceneGuard(ed, () => calls++);
    guard.arm();
    act(ed, id);
    expect([guard.isStale(), calls]).toEqual([stale, stale ? 1 : 0]);
  });

  it("ignores edits while disarmed and after dispose", () => {
    const { ed } = setup();
    const guard = sceneGuard(ed, () => {});
    ed.execute("node.add", rect);
    guard.arm();
    guard.disarm();
    ed.execute("node.add", rect);
    guard.arm();
    guard.dispose();
    ed.execute("node.add", rect);
    expect(guard.isStale()).toBe(false);
  });
});
