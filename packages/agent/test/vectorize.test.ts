import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkVectorRuntime, OllamaClient, USVG_DEFAULT_MODEL, USVG_MODELS, vectorizeReference,
  type GenerateRequest, type GenerateResult, type ModelTag, type VectorClient,
} from "../src/index.js";

const model = USVG_DEFAULT_MODEL;
const { digest, promptTokens } = USVG_MODELS[model];
const SVG = '<svg viewBox="0 0 2048 2048"><path d="M0 0L2048 2048" stroke="#000"/></svg>';
const wide = { width: 4, height: 2, data: new Uint8ClampedArray(32).fill(255) };
const png = new Uint8Array(40_000).map((_, i) => i);
const opts = { encodePng: () => png };
const installed = [{ name: model, digest }];

function client(reply: Partial<GenerateResult> = {}, tags: ModelTag[] = installed, seen: GenerateRequest[] = []): VectorClient {
  return {
    version: async () => "0.40.21",
    tags: async () => tags,
    generate: async (req) => {
      seen.push(req);
      return { response: SVG, latencyMs: 1, promptTokens, doneReason: "stop", ...reply };
    },
  };
}

function stockRuntime(): VectorClient {
  vi.stubGlobal("fetch", async (url: string) => {
    const path = new URL(url).pathname;
    if (path === "/api/version") return Response.json({ version: "0.40.21" });
    if (path === "/api/tags") return Response.json({ models: installed });
    return new Response('{"error":"llama-server process has terminated: error: load_hparams: unknown projector type: unlimitedsvg"}', { status: 500 });
  });
  return new OllamaClient("http://127.0.0.1:11434");
}

afterEach(() => vi.unstubAllGlobals());

describe("vectorizeReference", () => {
  it.each([
    ["a missing model", client({}, []), /not installed/],
    ["an unverified digest", client({}, [{ name: model, digest: "0".repeat(64) }]), /not the verified/],
    ["a truncated reply", client({ doneReason: "length" }), /cut off/],
    ["a tiled prompt", client({ promptTokens: 1207 }), /1207 prompt tokens/],
    ["too few prompt tokens", client({ promptTokens: 1059 }), /1059 prompt tokens/],
    ["active content", client({ response: '<svg viewBox="0 0 2048 2048"><script>alert(1)</script></svg>' }), /rejected: active/],
    ["a reply without <svg>", client({ response: "I cannot draw that." }), /no complete <svg>/],
  ])("rejects %s and suggests direct reconstruction", async (_, c, reason) => {
    const err: Error = await vectorizeReference(c, model, wide, opts).catch((e) => e);
    expect(err.message).toMatch(reason);
    expect(err.message).toMatch(/direct reconstruction/);
  });

  it("returns the sanitized SVG cropped to the reference", async () => {
    const seen: GenerateRequest[] = [];
    const res = await vectorizeReference(client({}, installed, seen), model, wide, opts);
    expect(res.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 512 2048 1024" width="4" height="2">')).toBe(true);
    expect(seen[0].images).toEqual([Buffer.from(png).toString("base64")]);
  });
});

describe("checkVectorRuntime", () => {
  it.each([
    ["Ollama fails", () => ({ ...client(), tags: () => Promise.reject(new Error("down")) }), "unreachable"],
    ["the model is missing", () => client({}, []), "missing"],
    ["the digest differs", () => client({}, [{ name: model, digest: "0".repeat(64) }]), "wrong-digest"],
    ["a stock runtime's projector load failure", stockRuntime, "unsupported"],
    ["the runtime tiles", () => client({ promptTokens: 1207 }), "tiled"],
    ["the runtime feeds one view", () => client(), "ok"],
  ])("reports %s", async (_, make, status) => {
    expect((await checkVectorRuntime(make(), model, opts)).status).toBe(status);
  });
});
