import { describe, expect, it } from "vitest";
import { checkVectorRuntime, ProjectorLoadError, USVG_DEFAULT_MODEL, USVG_MODELS, vectorizeReference, type GenerateResult, type ModelTag, type VectorClient } from "../src/index.js";

const model = USVG_DEFAULT_MODEL;
const { digest, promptTokens } = USVG_MODELS[model];
const SVG = '<svg viewBox="0 0 2048 2048"><path d="M0 0L2048 2048" stroke="#000"/></svg>';
const wide = { width: 4, height: 2, data: new Uint8ClampedArray(32).fill(255) };
const opts = { encodePng: () => new Uint8Array([137, 80, 78, 71]) };

function client(reply: Partial<GenerateResult> | Error, tags: ModelTag[] = [{ name: model, digest }]): VectorClient {
  return {
    version: async () => "0.40.21",
    tags: async () => tags,
    generate: async () => {
      if (reply instanceof Error) throw reply;
      return { response: SVG, latencyMs: 1, promptTokens, doneReason: "stop", ...reply };
    },
  };
}

describe("vectorizeReference", () => {
  it.each([
    ["a truncated reply", { doneReason: "length" }, /cut off/],
    ["a tiled prompt", { promptTokens: 1207 }, /1207 prompt tokens/],
    ["active content", { response: '<svg viewBox="0 0 2048 2048"><script>alert(1)</script></svg>' }, /rejected: active/],
    ["a reply without <svg>", { response: "I cannot draw that." }, /no complete <svg>/],
    ["a good reply", {}, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 512 2048 1024" width="4" height="2">'],
  ])("%s", async (_, reply, expected) => {
    const run = vectorizeReference(client(reply), model, wide, opts);
    if (expected instanceof RegExp) return expect(run).rejects.toThrow(expected);
    const res = await run;
    expect(res.svg.startsWith(expected)).toBe(true);
    expect(res.viewBox).toEqual([0, 512, 2048, 1024]);
  });
});

describe("checkVectorRuntime", () => {
  it.each([
    ["the model is missing", client({}, []), "missing"],
    ["the digest differs", client({}, [{ name: model, digest: "0".repeat(64) }]), "wrong-digest"],
    ["the runtime cannot load the projector", client(new ProjectorLoadError("Failed to load CLIP model")), "unsupported"],
    ["the runtime tiles", client({ promptTokens: 1207 }), "tiled"],
    ["the runtime feeds one view", client({}), "ok"],
  ])("reports %s", async (_, c, status) => {
    expect((await checkVectorRuntime(c, model, opts)).status).toBe(status);
  });
});
