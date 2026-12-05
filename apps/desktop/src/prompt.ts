import { OllamaClient, runStep, systemPrompt, type AttemptTrace, type ChatClient, type CheckIssue, type ScopeViolation, type SessionConfig, type StepOutcome } from "@raveanima/agent";
import type { Editor } from "@raveanima/core";

export const ollama = new OllamaClient("http://127.0.0.1:11434");
export const RECOMMENDED_MODEL = "qwen3.8:27b";
export const ATTEMPTS = 3;

// Stage 0 CLI defaults at the temperature of its recommendation (experiments/stage0/RESULTS.md); a fresh seed per
// run so running a prompt again gives a new sample.
export const sessionConfig = (model: string, scope?: string[]): SessionConfig => ({
  model,
  scope,
  think: false,
  attempts: ATTEMPTS,
  checks: true,
  options: { temperature: 0.7, seed: Math.floor(Math.random() * 2 ** 31), num_ctx: 16384, num_predict: 8192 },
});

export type PromptResult =
  | { kind: "applied"; commands: number; warnings: CheckIssue[] }
  | { kind: "rejected"; attempts: number; reason: string; outOfScope?: ScopeViolation[] }
  | { kind: "cancelled" }
  | { kind: "stale" }
  | { kind: "error"; message: string };

export interface PromptRun {
  cancel(): void;
  done: Promise<PromptResult>;
}

// The plan is written against the scene sent with the prompt, so a scene edit while the model is answering
// (UI, shortcut, undo or bridge) stops the run instead of applying the plan to a different document.
export function startPrompt(ed: Editor, client: ChatClient, cfg: SessionConfig, prompt: string, onAttempt: (a: AttemptTrace) => void): PromptRun {
  const ctl = new AbortController();
  let sent: string | null = null;
  let stale = false;
  const check = () => {
    if (sent === null || JSON.stringify(ed.doc) === sent) return;
    stale = true;
    ctl.abort();
  };
  const unsubscribe = ed.subscribe(check);
  const guarded: ChatClient = {
    chat: async (req, signal) => {
      sent = JSON.stringify(ed.doc);
      try {
        return await client.chat(req, signal);
      } finally {
        check();
        sent = null;
      }
    },
  };
  const done = runStep(guarded, ed, cfg, systemPrompt(ed), prompt, { signal: ctl.signal, onAttempt })
    .then((o) => toResult(o, stale), (err: unknown): PromptResult => ({ kind: "error", message: err instanceof Error ? err.message : String(err) }))
    .finally(unsubscribe);
  return { cancel: () => ctl.abort(), done };
}

function toResult(o: StepOutcome, stale: boolean): PromptResult {
  if (o.cancelled) return stale ? { kind: "stale" } : { kind: "cancelled" };
  if (o.applied) return { kind: "applied", commands: o.applied.length, warnings: o.checkWarnings ?? [] };
  const last = o.attempts.at(-1);
  return { kind: "rejected", attempts: o.attempts.length, reason: last?.error?.message ?? "no plan", outOfScope: last?.outOfScope };
}
