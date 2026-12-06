import { OllamaClient, runStep, systemPrompt, type AttemptTrace, type ChatClient, type CheckIssue, type InkGap, type ScopeViolation, type SessionConfig, type StepOutcome } from "@raveanima/agent";
import type { Editor, PaintIssue } from "@raveanima/core";
import { AUTO, usesAccent, type InkPref } from "./ink-pref";
import { sceneGuard } from "./sceneGuard";

export const ollama = new OllamaClient("http://127.0.0.1:11434");
export const RECOMMENDED_MODEL = "qwen3.8:27b";
export const ATTEMPTS = 3;

// Stage 0 CLI defaults at the temperature of its recommendation (experiments/stage0/RESULTS.md); a fresh seed per
// run so running a prompt again gives a new sample.
export const sessionConfig = (model: string, scope?: string[], ink: InkPref = AUTO): SessionConfig => ({
  model,
  scope,
  ...(ink.style === "auto" ? {} : { inkStyle: ink.style, ...(usesAccent(ink.style) ? { accent: ink.accent } : {}) }),
  think: false,
  attempts: ATTEMPTS,
  checks: true,
  options: { temperature: 0.7, seed: Math.floor(Math.random() * 2 ** 31), num_ctx: 16384, num_predict: 8192 },
});

export type PromptResult =
  | { kind: "applied"; commands: number; warnings: string[] }
  | { kind: "rejected"; attempts: number; reason: string; outOfScope?: ScopeViolation[]; paintIssues?: PaintIssue[]; inkGap?: InkGap["kind"] }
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
  const guard = sceneGuard(ed, () => ctl.abort());
  const guarded: ChatClient = {
    chat: async (req, signal) => {
      guard.arm();
      try {
        return await client.chat(req, signal);
      } finally {
        guard.disarm();
      }
    },
  };
  const done = runStep(guarded, ed, cfg, systemPrompt(ed), prompt, { signal: ctl.signal, onAttempt })
    .then((o) => toResult(o, guard.isStale()), (err: unknown): PromptResult => ({ kind: "error", message: err instanceof Error ? err.message : String(err) }))
    .finally(guard.dispose);
  return { cancel: () => ctl.abort(), done };
}

const CHECK_LABEL: Record<CheckIssue["check"], string> = { "off-canvas": "off canvas", "pivot-outside": "pivot outside the part" };
const GAP_LABEL = { empty: "nothing new can draw", unseen: "nothing new shows in the frame" } as const;

const warningLabels = (o: StepOutcome) => [...(o.checkWarnings ?? []).map((w) => `${w.name} ${CHECK_LABEL[w.check]}`), ...(o.inkWarnings ?? []).map((g) => GAP_LABEL[g.kind])];

function toResult(o: StepOutcome, stale: boolean): PromptResult {
  if (o.cancelled) return stale ? { kind: "stale" } : { kind: "cancelled" };
  if (o.applied) return { kind: "applied", commands: o.applied.length, warnings: warningLabels(o) };
  const last = o.attempts.at(-1);
  const style = last?.error?.stage === "style";
  return { kind: "rejected", attempts: o.attempts.length, reason: last?.error?.message ?? "no plan", outOfScope: last?.outOfScope, paintIssues: style ? last.paintIssues : undefined, inkGap: style ? last.inkGaps?.[0]?.kind : undefined };
}
