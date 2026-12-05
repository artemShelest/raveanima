import { describe, expect, it } from "vitest";
import { runStep, type ChatClient, type SessionConfig } from "../src/index.js";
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
