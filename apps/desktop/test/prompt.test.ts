import { describe, expect, it } from "vitest";
import type { ChatClient } from "@raveanima/agent";
import { createDocument, createEditor, type Editor } from "@raveanima/core";
import { sessionConfig, startPrompt } from "../src/prompt";

const rect = (name: string, width = 20) => ({ command: "node.add", ref: "", params: { type: "rect", props: { name, width, height: 20, transform: { x: 200, y: 150 } } } });
const reply = (...steps: object[]) => ({ content: JSON.stringify({ steps }), latencyMs: 0 });
const names = (ed: Editor) => Object.values(ed.doc.nodes).map((n) => n.name);

describe("startPrompt", () => {
  it.each([
    ["a scene edit", (ed: Editor) => ed.execute("node.add", { type: "ellipse", props: { name: "Mine" } }), [reply(rect("A"))], "stale", ["Mine"]],
    ["a selection change", (ed: Editor) => ed.execute("select.set", { ids: [] }), [reply(rect("A"))], "applied", ["A"]],
    ["nothing, with a rejected first plan", () => {}, [reply(rect("A", -5)), reply(rect("A"))], "applied", ["A"]],
  ])("during the model wait, %s gives %s", async (_, during, replies, kind, nodes) => {
    const ed = createEditor(createDocument({ name: "t", width: 400, height: 300, background: "#fff", fps: 30 }));
    const client: ChatClient = {
      chat: async () => {
        during(ed);
        return replies.shift()!;
      },
    };
    const result = await startPrompt(ed, client, sessionConfig("m"), "add A", () => {}).done;
    expect(result.kind).toBe(kind);
    expect(names(ed)).toEqual(nodes);
    expect(ed.history().undo).toHaveLength(1);
  });
});
