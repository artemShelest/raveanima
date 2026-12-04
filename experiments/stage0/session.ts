import type { Editor } from "../../packages/core/src/index.js";
import { correctionMessage, userMessage } from "./context.js";
import { previewBase64 } from "./evidence.js";
import type { ChatMessage, ChatResult, ModelOptions, OllamaClient } from "./ollama.js";
import { applyPlan, parsePlan, PlanError, PLAN_FORMAT, type AppliedStep, type Plan } from "./plan.js";

export interface SessionConfig {
  model: string;
  think: boolean;
  vision: boolean;
  attempts: number;
  options: ModelOptions;
}

export interface AttemptTrace {
  attempt: number;
  raw: string;
  thinking?: string;
  latencyMs: number;
  loadMs?: number;
  promptEvalMs?: number;
  evalMs?: number;
  promptTokens?: number;
  evalTokens?: number;
  doneReason?: string;
  nearContextLimit: boolean;
  plan?: Plan;
  applied: AppliedStep[];
  error?: { stage: PlanError["stage"]; message: string; stepIndex?: number; command?: string };
}

export interface StepOutcome {
  context: string;
  attempts: AttemptTrace[];
  applied?: AppliedStep[];
}

export class StepAborted extends Error {
  constructor(
    readonly outcome: StepOutcome,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

// Ollama truncates an overflowing prompt silently; flag attempts that may have lost context.
const CONTEXT_MARGIN = 0.95;

export async function runStep(client: OllamaClient, ed: Editor, cfg: SessionConfig, system: string, stepId: string, prompt: string): Promise<StepOutcome> {
  const context = userMessage(ed, prompt);
  const images = cfg.vision ? [await previewBase64(ed.doc, ed.state.time)] : undefined;
  let messages: ChatMessage[] = [
    { role: "system", content: system },
    { role: "user", content: context, images },
  ];
  const attempts: AttemptTrace[] = [];
  for (let n = 1; n <= cfg.attempts; n++) {
    let reply: ChatResult;
    try {
      reply = await client.chat({ model: cfg.model, messages, format: PLAN_FORMAT, think: cfg.think, options: cfg.options });
    } catch (err) {
      throw new StepAborted({ context, attempts }, err);
    }
    const nearContextLimit = (reply.promptTokens ?? 0) + (reply.evalTokens ?? 0) >= cfg.options.num_ctx * CONTEXT_MARGIN;
    const attempt = { ...applyReply(ed, reply, n, `stage0-${stepId}-${n}`), nearContextLimit };
    attempts.push(attempt);
    log(stepId, attempt);
    if (!attempt.error) return { context, attempts, applied: attempt.applied };
    messages = [...messages, { role: "assistant", content: echoed(reply) }, { role: "user", content: correctionMessage(attempt.error.message) }];
  }
  return { context, attempts };
}

function wasCutOff(reply: ChatResult): boolean {
  return reply.doneReason === "length";
}

// A cut-off reply is useless to the model and can fill the context window on the next attempt.
function echoed(reply: ChatResult): string {
  return wasCutOff(reply) ? `(reply cut off after ${reply.evalTokens ?? "?"} tokens; omitted)` : reply.content;
}

function applyReply(ed: Editor, reply: ChatResult, attempt: number, historyKey: string): Omit<AttemptTrace, "nearContextLimit"> {
  const { content: raw, ...meta } = reply;
  const base = { attempt, raw, ...meta };
  let plan: Plan;
  try {
    plan = parsePlan(reply.content);
  } catch (err) {
    const e = err as PlanError;
    const cutOff = wasCutOff(reply) ? "The reply was cut off before the JSON ended; use fewer, simpler steps. " : "";
    return { ...base, applied: [], error: { stage: e.stage, message: cutOff + e.message } };
  }
  const { applied, error } = applyPlan(ed, plan, historyKey);
  if (!error) return { ...base, plan, applied };
  return { ...base, plan, applied, error: { stage: error.stage, message: error.message, stepIndex: error.stepIndex, command: error.command } };
}

function log(stepId: string, a: AttemptTrace): void {
  const status = a.error ? `rejected (${a.error.stage}): ${a.error.message.slice(0, 240)}` : `applied ${a.applied.length} commands`;
  process.stderr.write(`step ${stepId} attempt ${a.attempt}: ${(a.latencyMs / 1000).toFixed(1)}s, ${a.evalTokens ?? "?"} tokens out, ${status}\n`);
}
