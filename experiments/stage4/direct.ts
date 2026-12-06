import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadImage } from "@napi-rs/canvas";
import { z } from "zod";
import { OllamaClient, runStep, StepError, systemPrompt, type SessionConfig, type StepOutcome } from "@raveanima/agent";
import { createDocument, createEditor } from "@raveanima/core";
import { writeDocument } from "../../packages/headless/src/io.js";
import { renderPng } from "../../packages/headless/src/render.js";
import { compareSheet, diff, DIFF_THRESHOLD, pixels } from "./fidelity.js";
import { attemptSummary, gitCommit, MODEL_ARGS, MODEL_USAGE, modelDigest, modelOptions, parseCli, tree } from "./harness.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));

// The whole user request per variant; runStep prefixes it with the (empty) scene and attaches the reference.
const PROMPTS = {
  text: "Recreate this reference drawing as editable vector parts: one named group per object, each independently movable part (head, body, each leg, tail) its own named node or group with its pivot at the joint. Match the shapes, colours and placement of the attached reference image on the artboard.",
  none: "Recreate the attached reference image.",
} as const;

const USAGE = `Usage: npx tsx experiments/stage4/direct.ts [--prompt text|none] [--fixture fixtures/cat.png] [--out dir]
  ${MODEL_USAGE}`;

const Args = z.object({
  prompt: z.enum(["text", "none"]).default("text"),
  fixture: z.string().default(join(HERE, "fixtures/cat.png")),
  out: z.string().optional(),
  ...MODEL_ARGS,
});

function cornerColour(data: Uint8ClampedArray): string {
  return `#${[0, 1, 2].map((c) => data[c]!.toString(16).padStart(2, "0")).join("")}`;
}

async function main(): Promise<void> {
  const args = parseCli(process.argv.slice(2), Args, USAGE);
  const client = new OllamaClient(args.ollama);
  const caps = await client.capabilities(args.model);
  if (!caps.includes("vision")) throw new Error(`model "${args.model}" has no vision capability (it has: ${caps.join(", ")})`);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = resolve(args.out ?? join(HERE, "out", `direct-${args.prompt}-${args.model.replace(/[^\w.-]+/g, "-")}${args.think ? "-think" : ""}-${stamp}`));
  mkdirSync(out, { recursive: true });
  const file = (name: string) => join(out, name);

  const png = readFileSync(args.fixture);
  const ref = await loadImage(png);
  const { width: W, height: H } = ref;
  const refPixels = pixels(ref, W, H);
  const background = cornerColour(refPixels);
  const ed = createEditor(createDocument({ name: "reference", width: W, height: H, background }));
  const system = systemPrompt(ed);
  writeFileSync(file("system-prompt.txt"), system);
  const cfg: SessionConfig = {
    model: args.model,
    think: args.think,
    attempts: args.attempts,
    checks: true,
    options: modelOptions(args),
    previewPng: async () => png.toString("base64"),
  };
  const metrics: Record<string, unknown> = {
    fixture: args.fixture,
    variant: args.prompt,
    request: PROMPTS[args.prompt],
    model: args.model,
    commit: gitCommit(),
    startedAt: new Date().toISOString(),
    ollama: { version: await client.version(), digest: await modelDigest(client, args.model) },
    settings: { ...cfg.options, think: cfg.think, attempts: cfg.attempts, checks: cfg.checks },
    artboard: { width: W, height: H, background },
  };
  const save = (outcome?: StepOutcome) => {
    if (outcome) {
      metrics.attempts = outcome.attempts.map(attemptSummary);
      metrics.latencyMs = outcome.attempts.reduce((s, a) => s + a.latencyMs, 0);
      metrics.rejectedPlans = outcome.attempts.filter((a) => a.error).length;
      metrics.applied = outcome.applied !== undefined;
      metrics.checkWarnings = outcome.checkWarnings;
      writeFileSync(file("trace.json"), `${JSON.stringify(outcome, null, 2)}\n`);
    }
    writeFileSync(file("metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
  };

  let outcome: StepOutcome;
  try {
    outcome = await runStep(client, ed, cfg, system, PROMPTS[args.prompt], {
      onAttempt: (a) => process.stderr.write(`attempt ${a.attempt}: ${(a.latencyMs / 1000).toFixed(1)} s, ${a.evalTokens ?? "?"} tokens, ${a.error ? `rejected (${a.error.stage})` : `applied ${a.applied.length}`}\n`),
    });
  } catch (err) {
    if (err instanceof StepError) save(err.outcome);
    throw err;
  }
  save(outcome);
  if (!outcome.applied) throw new Error(`no plan applied after ${outcome.attempts.length} attempts; see trace.json`);

  writeDocument(file("direct.anima"), ed.doc);
  const render = await renderPng(ed.doc);
  writeFileSync(file("render.png"), render);
  const img = await loadImage(render);
  metrics.fidelity = { threshold: DIFF_THRESHOLD, referenceVsRender: diff(refPixels, pixels(img, W, H)) };
  metrics.nodes = Object.keys(ed.doc.nodes).length;
  metrics.hierarchy = tree(ed.doc);
  writeFileSync(file("compare.png"), compareSheet([["reference", ref], ["direct reconstruction", img]], W, H));
  metrics.finishedAt = new Date().toISOString();
  save();
  process.stdout.write(`${JSON.stringify({ out, latencyMs: metrics.latencyMs, attempts: outcome.attempts.length, nodes: metrics.nodes, fidelity: metrics.fidelity })}\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`direct: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
