import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import type { AttemptTrace, ModelOptions, OllamaClient } from "@raveanima/agent";
import type { AnimaDocument } from "@raveanima/core";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const TAGS_TIMEOUT_MS = 10_000;

export const MODEL_ARGS = {
  model: z.string().default("gemma4:31b-it-q4_K_M"),
  think: z.boolean().default(false),
  attempts: z.coerce.number().int().min(1).default(3),
  ollama: z.string().default("http://127.0.0.1:11434"),
  temperature: z.coerce.number().min(0).default(0),
  seed: z.coerce.number().int().default(42),
  "num-ctx": z.coerce.number().int().positive().default(16384),
  "num-predict": z.coerce.number().int().positive().default(8192),
};

export const MODEL_USAGE = "[--model gemma4:31b-it-q4_K_M] [--think] [--attempts 3] [--ollama http://127.0.0.1:11434] [--temperature 0] [--seed 42] [--num-ctx 16384] [--num-predict 8192]";

export function parseCli<T extends z.ZodObject>(argv: string[], schema: T, usage: string): z.infer<T> {
  const options = Object.fromEntries(Object.keys(schema.shape).map((k) => [k, { type: k === "think" ? ("boolean" as const) : ("string" as const) }]));
  const { values } = parseArgs({ args: argv, options });
  const res = schema.safeParse(values);
  if (!res.success) throw new Error(`${res.error.issues.map((i) => `--${i.path.join(".")}: ${i.message}`).join("; ")}\n${usage}`);
  return res.data;
}

export const modelOptions = (a: { temperature: number; seed: number; "num-ctx": number; "num-predict": number }): ModelOptions => ({
  temperature: a.temperature,
  seed: a.seed,
  num_ctx: a["num-ctx"],
  num_predict: a["num-predict"],
});

export interface TreeNode {
  id: string;
  name: string;
  type: string;
  pivot?: [number, number];
  children?: TreeNode[];
}

export function tree(doc: AnimaDocument, ids = doc.root): TreeNode[] {
  return ids.map((id) => {
    const n = doc.nodes[id]!;
    const { originX, originY } = n.transform;
    return { id, name: n.name, type: n.type, ...(originX || originY ? { pivot: [+originX.toFixed(1), +originY.toFixed(1)] as [number, number] } : {}), ...(n.type === "group" ? { children: tree(doc, n.children) } : {}) };
  });
}

export function gitCommit(): { commit: string; dirty: boolean } | undefined {
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: HERE, encoding: "utf8" }).trim();
    return { commit: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain", "--untracked-files=no") !== "" };
  } catch {
    return undefined;
  }
}

export async function modelDigest(client: OllamaClient, model: string): Promise<string | undefined> {
  const res = await fetch(`${client.base}/api/tags`, { redirect: "error", signal: AbortSignal.timeout(TAGS_TIMEOUT_MS) });
  const tags = z.object({ models: z.array(z.object({ name: z.string(), digest: z.string() })) }).parse(await res.json());
  return tags.models.find((m) => m.name === model)?.digest;
}

export const attemptSummary = ({ attempt, latencyMs, loadMs, promptTokens, evalTokens, doneReason, applied, checks, error }: AttemptTrace) => ({
  attempt,
  latencyMs,
  loadMs,
  promptTokens,
  evalTokens,
  doneReason,
  commands: applied.length,
  checks: checks?.map((c) => `${c.check} ${c.name}`),
  error: error && `${error.stage}: ${error.message.slice(0, 300)}`,
});
