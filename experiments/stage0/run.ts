import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  ALLOWED_COMMANDS,
  diffScenes,
  OllamaClient,
  runStep,
  StepError,
  systemPrompt,
  type AttemptTrace,
  type SceneDiff,
  type SessionConfig,
  type StepOutcome,
} from "@raveanima/agent";
import { clone, createDocument, createEditor, INK_STYLES, type AnimaDocument, type Editor } from "@raveanima/core";
import { previewBase64, writeFinalEvidence, writeStepEvidence, type FinalEvidence } from "./evidence.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));

const USAGE = `Usage: npx tsx experiments/stage0/run.ts --model <name> [--fixture path] [--out dir] [--vision] [--think]
  [--temperature 0] [--seed 42] [--num-ctx 16384] [--num-predict 8192] [--attempts 3]
  [--ollama http://127.0.0.1:11434] [--steps 1,2] [--no-checks] [--style auto] [--accent #c44b35]`;

const Fixture = z.strictObject({
  name: z.string().min(1),
  document: z.strictObject({ width: z.number().int().positive(), height: z.number().int().positive(), background: z.string(), fps: z.number().int().positive() }),
  steps: z.array(z.strictObject({ id: z.string().regex(/^[\w-]+$/), prompt: z.string().min(1) })).min(1),
});
type Fixture = z.infer<typeof Fixture>;

const Args = z.object({
  model: z.string({ error: "is required" }).min(1, "is required"),
  fixture: z.string().default(join(HERE, "fixtures/cat.json")),
  out: z.string().optional(),
  vision: z.boolean().default(false),
  think: z.boolean().default(false),
  temperature: z.coerce.number().min(0).default(0),
  seed: z.coerce.number().int().default(42),
  "num-ctx": z.coerce.number().int().positive().default(16384),
  "num-predict": z.coerce.number().int().positive().default(8192),
  attempts: z.coerce.number().int().min(1).default(3),
  ollama: z.string().default("http://127.0.0.1:11434"),
  steps: z.string().optional(),
  "no-checks": z.boolean().default(false),
  style: z.enum(INK_STYLES).default("auto"),
  accent: z.string().optional(),
});
type Args = z.infer<typeof Args>;

interface StepTrace {
  id: string;
  prompt: string;
  ok: boolean;
  context: string;
  attempts: AttemptTrace[];
  applied?: AttemptTrace["applied"];
  checkWarnings?: StepOutcome["checkWarnings"];
  inkWarnings?: StepOutcome["inkWarnings"];
  diff?: SceneDiff;
  undoSteps: string[];
  files: string[];
}

function parseCli(argv: string[]): Args {
  const { values } = parseArgs({
    args: argv,
    options: {
      model: { type: "string" }, fixture: { type: "string" }, out: { type: "string" }, vision: { type: "boolean" }, think: { type: "boolean" },
      temperature: { type: "string" }, seed: { type: "string" }, "num-ctx": { type: "string" }, "num-predict": { type: "string" },
      attempts: { type: "string" }, ollama: { type: "string" }, steps: { type: "string" }, "no-checks": { type: "boolean" },
      style: { type: "string" }, accent: { type: "string" },
    },
  });
  const res = Args.safeParse(values);
  if (!res.success) throw new Error(`${res.error.issues.map((i) => `--${i.path.join(".")}: ${i.message}`).join("; ")}\n${USAGE}`);
  return res.data;
}

function selectSteps(fixture: Fixture, filter?: string): Fixture["steps"] {
  if (!filter) return fixture.steps;
  const ids = filter.split(",").map((s) => s.trim());
  const unknown = ids.filter((id) => !fixture.steps.some((s) => s.id === id));
  if (unknown.length) throw new Error(`--steps: unknown step id(s) ${unknown.join(", ")}; the fixture has ${fixture.steps.map((s) => s.id).join(", ")}`);
  return fixture.steps.filter((s) => ids.includes(s.id));
}

async function checkModel(client: OllamaClient, args: Args): Promise<string[]> {
  const caps = await client.capabilities(args.model);
  if (args.vision && !caps.includes("vision")) throw new Error(`--vision: model "${args.model}" has no vision capability (it has: ${caps.join(", ")}).`);
  if (args.think && !caps.includes("thinking")) throw new Error(`--think: model "${args.model}" has no thinking capability (it has: ${caps.join(", ")}).`);
  return caps;
}

function gitCommit(): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: HERE, encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
}

function defaultOut(model: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return join(HERE, "out", `${model.replace(/[^\w.-]+/g, "-")}-${stamp}`);
}

class StepTraceError extends Error {
  constructor(
    readonly trace: StepTrace,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

function stepTrace(step: Fixture["steps"][number], outcome: StepOutcome, before: AnimaDocument, ed: Editor): StepTrace {
  const ok = outcome.applied !== undefined;
  return { id: step.id, prompt: step.prompt, ok, ...outcome, diff: ok ? diffScenes(before, ed.doc) : undefined, undoSteps: ed.history().undo, files: [] };
}

async function runFixtureStep(client: OllamaClient, ed: Editor, cfg: SessionConfig, system: string, out: string, step: Fixture["steps"][number]): Promise<StepTrace> {
  process.stderr.write(`step ${step.id}: ${step.prompt}\n`);
  const before = clone(ed.doc);
  let outcome: StepOutcome;
  try {
    outcome = await runStep(client, ed, cfg, system, step.prompt, { onAttempt: (a) => log(step.id, a) });
  } catch (err) {
    throw err instanceof StepError ? new StepTraceError(stepTrace(step, err.outcome, before, ed), err) : err;
  }
  const trace = stepTrace(step, outcome, before, ed);
  try {
    return { ...trace, files: await writeStepEvidence(out, step.id, ed.doc) };
  } catch (err) {
    throw new StepTraceError(trace, err);
  }
}

function log(stepId: string, a: AttemptTrace): void {
  if (a.checksSkipped) process.stderr.write(`scene checks skipped: ${a.checksSkipped}\n`);
  const warned = !a.error && a.checks?.length ? `, kept with ${a.checks.length} check warning(s)` : "";
  const status = a.error ? `rejected (${a.error.stage}): ${a.error.message.slice(0, 240)}` : `applied ${a.applied.length} commands${warned}`;
  process.stderr.write(`step ${stepId} attempt ${a.attempt}: ${(a.latencyMs / 1000).toFixed(1)}s, ${a.evalTokens ?? "?"} tokens out, ${status}\n`);
}

async function main(): Promise<void> {
  const args = parseCli(process.argv.slice(2));
  const fixture = Fixture.parse(JSON.parse(readFileSync(args.fixture, "utf8")));
  const steps = selectSteps(fixture, args.steps);
  const client = new OllamaClient(args.ollama);
  const ollamaVersion = await client.version();
  const capabilities = await checkModel(client, args);
  const out = resolve(args.out ?? defaultOut(args.model));
  mkdirSync(out, { recursive: true });

  const ed = createEditor(createDocument({ name: fixture.name, ...fixture.document }));
  const system = systemPrompt(ed);
  writeFileSync(join(out, "system-prompt.txt"), system);
  const cfg: SessionConfig = {
    model: args.model,
    think: args.think,
    attempts: args.attempts,
    checks: !args["no-checks"],
    options: { temperature: args.temperature, seed: args.seed, num_ctx: args["num-ctx"], num_predict: args["num-predict"] },
    previewPng: args.vision ? previewBase64 : undefined,
    inkStyle: args.style,
    accent: args.accent,
  };
  const trace = {
    startedAt: new Date().toISOString(),
    commit: gitCommit(),
    fixture: relative(process.cwd(), resolve(args.fixture)),
    model: args.model,
    ollama: { url: client.base, version: ollamaVersion, capabilities },
    options: { ...cfg.options, think: cfg.think, vision: args.vision, attempts: cfg.attempts, checks: cfg.checks, inkStyle: cfg.inkStyle, accent: cfg.accent },
    allowedCommands: ALLOWED_COMMANDS,
    systemPrompt: { file: "system-prompt.txt", chars: system.length },
    steps: [] as StepTrace[],
    final: undefined as FinalEvidence | undefined,
    error: undefined as string | undefined,
  };
  const save = () => writeFileSync(join(out, "trace.json"), JSON.stringify(trace, null, 2) + "\n");

  try {
    for (const step of steps) {
      try {
        trace.steps.push(await runFixtureStep(client, ed, cfg, system, out, step));
      } catch (err) {
        if (err instanceof StepTraceError) trace.steps.push(err.trace);
        throw err;
      }
      save();
    }
    trace.final = await writeFinalEvidence(out, ed.doc);
  } catch (err) {
    trace.error = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    save();
  }
  const summary = trace.steps.map((s) => `${s.id}:${s.ok ? "ok" : "failed"}/${s.attempts.length}${s.checkWarnings || s.inkWarnings ? "+warn" : ""}`).join(" ");
  process.stdout.write(`${JSON.stringify({ out, steps: summary, reopenedEqual: trace.final.reopenedEqual })}\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`stage0: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
