import { describe, expect, it } from "vitest";
import { insertNode, makeNode, type Editor, type InkStyle } from "@raveanima/core";
import { runStep, type ChatClient, type ChatRequest, type InkGap, type SessionConfig } from "../src/index.js";
import { newEditor, rect, snapshot } from "./scene.js";

const cfg: SessionConfig = { model: "m", think: false, attempts: 3, checks: true, options: { temperature: 0, seed: 1, num_ctx: 16384, num_predict: 512 } };
const reply = (...steps: object[]) => ({ content: JSON.stringify({ steps }), latencyMs: 0 });
const scripted = (...replies: ReturnType<typeof reply>[]): ChatClient => ({ chat: async () => replies.shift()! });

const catAndSun = () => {
  const ed = newEditor();
  const add = (name: string) => (ed.execute("node.add", { type: "rect", props: { name, width: 20, height: 20, transform: { x: 100, y: 100 } } }) as { id: string }).id;
  const sun = add("Sun");
  const tail = add("Tail");
  const cat = (ed.execute("node.group", { ids: [tail], name: "Cat" }) as { id: string }).id;
  ed.execute("anim.new", { name: "Shot" });
  return { ed, sun, tail, cat };
};

describe("runStep", () => {
  it("makes each accepted prompt one undo step", async () => {
    const ed = newEditor();
    const client = scripted(reply(rect("A"), rect("B")), reply(rect("C")));
    await runStep(client, ed, cfg, "sys", "add A and B");
    await runStep(client, ed, cfg, "sys", "add C");
    expect(ed.history().undo).toHaveLength(2);
    ed.undo();
    expect(Object.values(ed.doc.nodes).map((n) => n.name)).toEqual(["A", "B"]);
  });

  it.each([
    ["an in-scope change", (ids: Record<string, string>) => ({ command: "node.update", ref: "", params: { id: ids.tail, props: { width: 60 } } }), null],
    ["a change to an out-of-scope node", (ids: Record<string, string>) => ({ command: "node.update", ref: "", params: { id: ids.sun, props: { width: 60 } } }), "Sun"],
    ["a new node outside the scope", () => rect("Moon"), null],
    ["a track on an out-of-scope node", (ids: Record<string, string>) => ({ command: "keyframe.set", ref: "", params: { nodeId: ids.cat, prop: "transform.x", time: 1, value: 50 } }), "Cat"],
  ])("with the tail selected, the step keeps %s only if no other node changed", async (_, step, outside) => {
    const { ed, ...ids } = catAndSun();
    const before = snapshot(ed);
    const client: ChatClient = { chat: async () => reply(step(ids)) };
    const outcome = await runStep(client, ed, { ...cfg, scope: [ids.tail] }, "sys", "edit");
    if (!outside) return expect(outcome.applied).toBeDefined();
    expect(outcome.attempts).toHaveLength(cfg.attempts);
    expect(outcome.attempts.at(-1)?.outOfScope?.map((v) => v.name)).toEqual([outside]);
    expect(snapshot(ed)).toEqual(before);
  });

  const eye = (fill: string | null) => reply({ command: "node.add", ref: "eye", params: { type: "rect", props: { name: "Eye", width: 20, height: 20, transform: { x: 200, y: 150 }, fill, stroke: { paint: "#202020", width: 3 } } } });

  // Existing off-style artwork: Sun keeps the default red fill, Flag animates red to blue.
  const offStyleScene = () => {
    const ed = newEditor();
    const add = (name: string, fill?: string | null) => ed.execute<{ id: string }>("node.add", { type: "rect", props: { name, ...(fill !== undefined ? { fill, stroke: { paint: "#202020", width: 3 } } : {}) } }).id;
    const ids = { sun: add("Sun"), flag: add("Flag", "#ff0000"), box: add("Box", null) };
    ed.execute("anim.new", { loop: "none", duration: 2 });
    ed.execute("keyframe.set", { nodeId: ids.flag, prop: "fill.color", time: 0, value: "#ff0000" });
    ed.execute("keyframe.set", { nodeId: ids.flag, prop: "fill.color", time: 2, value: "#0000ff" });
    return { ed, ids };
  };
  const key = (nodeId: string, prop: string, time: number, value: unknown) => ({ command: "keyframe.set", ref: "", params: { nodeId, prop, time, value } });
  const slip = { content: "not json", latencyMs: 0 };
  const robot = { command: "node.add", ref: "robot", params: { type: "group", props: { name: "Robot" } } };
  const head = { command: "node.add", ref: "", params: { type: "rect", parent: "$robot", props: { name: "Head", width: 40, height: 40, transform: { x: 200, y: 150 }, fill: null, stroke: { paint: "#202020", width: 3 } } } };
  type Ids = ReturnType<typeof offStyleScene>["ids"];

  it.each<[string, InkStyle, number, (ids: Ids) => ReturnType<typeof reply>[], number, boolean, RegExp?]>([
    ["auto applies an ink fill unchecked", "auto", 3, () => [eye("#202020")], 1, true],
    ["strokes applies the plan repaired after one message naming the paint", "strokes", 3, () => [eye("#202020"), eye(null)], 2, true, /"Eye" \(your ref "eye"\): fill #202020.*; a fill must be none/],
    ["strokes ends unapplied when the one repair is still off-style", "strokes", 3, () => [eye("#202020"), eye("#707070"), eye(null)], 2, false],
    ["the repair runs past a one-attempt budget", "strokes", 1, () => [eye("#202020"), eye(null)], 2, true],
    ["a slip on the repair attempt still gets a retry", "strokes", 1, () => [eye("#202020"), slip, eye(null)], 3, true],
    ["keys on another node leave the existing colour animation alone", "strokes", 1, (ids) => [reply(key(ids.box, "opacity", 0.7, 1), key(ids.box, "transform.x", 0.3, 50))], 1, true],
    ["strokes applies the plan repaired after adding only an empty group", "strokes", 3, () => [reply(robot), reply(robot, head)], 2, true, /nothing the plan added can draw[^]*"Robot" \(your ref "robot"\) at the root: an empty group draws nothing/],
    ["an edit deleting one of several nodes is applied at once", "strokes", 3, (ids) => [reply({ command: "node.delete", ref: "", params: { ids: [ids.box] } })], 1, true],
    ["recolouring the existing off-style Sun is the plan's issue", "strokes", 3, (ids) => Array(3).fill(reply({ command: "node.update", ref: "", params: { id: ids.sun, props: { fill: "#00ff00" } } })), 2, false, /"Sun": fill #00ff00/],
  ])("%s", async (_, inkStyle, attempts, script, calls, applied, repairNames) => {
    const { ed, ids } = offStyleScene();
    const before = snapshot(ed);
    const replies = script(ids);
    const sent: ChatRequest[] = [];
    const client: ChatClient = { chat: async (req) => (sent.push(req), replies.shift()!) };
    const outcome = await runStep(client, ed, { ...cfg, attempts, inkStyle }, "sys", "draw");
    expect(sent).toHaveLength(calls);
    expect(sent[0]!.messages[1]!.content.includes("Paint contract")).toBe(inkStyle !== "auto");
    expect(outcome.applied !== undefined).toBe(applied);
    if (repairNames) expect(sent[1]!.messages.at(-1)!.content).toMatch(repairNames);
    if (applied) return;
    expect(snapshot(ed)).toEqual(before);
    expect(outcome.attempts.at(-1)!.error?.stage).toBe("style");
  });

  const hidden = reply({ command: "node.add", ref: "", params: { type: "rect", props: { name: "Kite", visible: false, width: 20, height: 20, transform: { x: 200, y: 150 }, fill: null, stroke: { paint: "#202020", width: 3 } } } });
  it.each<[string, () => Editor, boolean, ReturnType<typeof reply>[], number, InkGap["kind"][] | null]>([
    ["a second empty group on a blank scene rolls back", newEditor, false, [reply(robot), reply(robot)], 2, null],
    ["an unseen addition is kept with a warning after its repair", () => offStyleScene().ed, false, [hidden, hidden], 2, ["unseen"]],
    ["an unseen addition after a paint repair still gets its own repair", () => offStyleScene().ed, false, [eye("#202020"), hidden, hidden], 3, ["unseen"]],
    ["strictInkGaps fails an unseen addition after its repair", () => offStyleScene().ed, true, [hidden, hidden], 2, null],
  ])("%s", async (_, scene, strictInkGaps, replies, calls, warnings) => {
    const ed = scene();
    const before = snapshot(ed);
    const outcome = await runStep(scripted(...replies), ed, { ...cfg, inkStyle: "strokes", strictInkGaps }, "sys", "draw");
    expect(outcome.attempts).toHaveLength(calls);
    expect(outcome.inkWarnings?.map((g) => g.kind) ?? null).toEqual(warnings);
    if (warnings) return expect(ed.history().undo).toHaveLength(before.history.undo.length + 1);
    expect(outcome.applied).toBeUndefined();
    expect(snapshot(ed)).toEqual(before);
  });

  const ring = (name: string, y: number) => ({ type: "ellipse", props: { name, width: 60, height: 60, transform: { x: 200, y }, fill: null, stroke: { paint: "#202020", width: 3 } } });
  it.each<[string, boolean, boolean, string[]]>([
    ["no scope knocks out every shape over the line", false, false, ["Ring", "Wheel"]],
    ["a scope leaves an out-of-scope shape over the line unfilled", true, false, ["Wheel"]],
    ["a scene too large for the pass keeps the plan unfilled", false, true, []],
  ])("%s, in the plan's undo step", async (_, scoped, crowded, knocked) => {
    const ed = newEditor();
    for (let i = 0; crowded && i < 2000; i++) insertNode(ed.doc, makeNode(ed.doc, "rect", { name: `Dot ${i}`, width: 2, height: 2, transform: { x: 10 + (i % 50) * 7, y: 10 + Math.floor(i / 50) * 7 } }));
    ed.execute("node.add", { type: "path", props: { name: "Edge", points: [{ x: 200, y: 0 }, { x: 200, y: 300 }], closed: false, fill: null, stroke: { paint: "#202020", width: 3 } } });
    ed.execute("node.add", ring("Ring", 80));
    const tag = ed.execute<{ id: string }>("node.add", { type: "rect", props: { name: "Tag", width: 20, height: 20, transform: { x: 60, y: 60 }, fill: null, stroke: { paint: "#202020", width: 3 } } }).id;
    const before = snapshot(ed);
    const outcome = await runStep(scripted(reply({ command: "node.add", ref: "", params: ring("Wheel", 220) })), ed, { ...cfg, inkStyle: "strokes", ...(scoped ? { scope: [tag] } : {}) }, "sys", "draw");
    const { knockouts: ids = [], knockoutsSkipped } = outcome.attempts.at(-1)!;
    expect(outcome.applied).toBeDefined();
    expect(knockoutsSkipped !== undefined).toBe(crowded);
    expect(ids.map((id) => ed.doc.nodes[id]!.name).sort()).toEqual(knocked);
    for (const id of ids) expect(ed.doc.nodes[id]!.fill).toEqual({ type: "solid", color: "#fff" });
    ed.undo();
    expect(snapshot(ed).doc).toEqual(before.doc);
  });

  it("refuses an ink style on a toned document before calling the model", async () => {
    const ed = newEditor();
    ed.execute("style.set", { tone: "ink" });
    const client: ChatClient = { chat: async () => expect.unreachable() };
    await expect(runStep(client, ed, { ...cfg, inkStyle: "strokes" }, "sys", "draw")).rejects.toThrow(/tone is ink/);
  });

  it.each([
    ["rejects", (signal: AbortSignal) => Promise.reject(signal.reason)],
    ["answers anyway", () => Promise.resolve(reply(rect("A")))],
  ])("reports a step cancelled while the model %s as cancelled, scene unchanged", async (_, settle) => {
    const ed = newEditor();
    const before = snapshot(ed);
    const ctl = new AbortController();
    const client: ChatClient = {
      chat: (_req, signal) => {
        ctl.abort();
        return settle(signal!);
      },
    };
    const outcome = await runStep(client, ed, cfg, "sys", "add A", { signal: ctl.signal });
    expect(outcome).toMatchObject({ cancelled: true, attempts: [] });
    expect(snapshot(ed)).toEqual(before);
  });
});
