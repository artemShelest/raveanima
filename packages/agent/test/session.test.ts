import { describe, expect, it } from "vitest";
import { runStep, type ChatClient, type SessionConfig } from "../src/index.js";
import { newEditor, rect, snapshot } from "./scene.js";

const cfg: SessionConfig = { model: "m", think: false, attempts: 3, checks: true, options: { temperature: 0, seed: 1, num_ctx: 16384, num_predict: 512 } };
const reply = (...steps: object[]) => ({ content: JSON.stringify({ steps }), latencyMs: 0 });
const scripted = (...replies: ReturnType<typeof reply>[]): ChatClient => ({ chat: async () => replies.shift()! });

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
