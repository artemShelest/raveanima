import { describe, expect, it } from "vitest";
import type { InkStyle } from "@raveanima/core";
import { runStep, type ChatClient, type ChatRequest, type SessionConfig } from "../src/index.js";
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

  it.each<[string, InkStyle, ReturnType<typeof reply>[], number, boolean]>([
    ["auto applies an ink fill unchecked", "auto", [eye("#202020")], 1, true],
    ["strokes applies the repaired plan after one repair", "strokes", [eye("#202020"), eye(null)], 2, true],
    ["strokes fails, scene unchanged, when the one repair is still off-style", "strokes", [eye("#202020"), eye("#707070"), eye(null)], 2, false],
  ])("%s; an existing off-style node is not the plan's fault", async (_, inkStyle, replies, calls, applied) => {
    const ed = newEditor();
    ed.execute("node.add", { type: "rect", props: { name: "Sun" } });
    const before = snapshot(ed);
    const sent: ChatRequest[] = [];
    const client: ChatClient = { chat: async (req) => (sent.push(req), replies.shift()!) };
    const outcome = await runStep(client, ed, { ...cfg, inkStyle }, "sys", "draw an eye");
    expect(sent).toHaveLength(calls);
    expect(sent[0]!.messages[1]!.content.includes("Paint contract")).toBe(inkStyle !== "auto");
    expect(outcome.applied !== undefined).toBe(applied);
    if (calls > 1) expect(sent[1]!.messages.at(-1)!.content).toContain('"Eye" (your ref "eye"): fill #202020; a fill must be none');
    if (applied) return;
    expect(snapshot(ed)).toEqual(before);
    expect(outcome.attempts.at(-1)!.paintIssues).toMatchObject([{ name: "Eye", role: "fill", paint: "#707070" }]);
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
