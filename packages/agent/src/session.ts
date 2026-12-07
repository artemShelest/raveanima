import { parseColor, type AnimaDocument, type Color, type Editor, type InkStyle, type PaintIssue } from "@raveanima/core";
import { issuesMessage, sceneIssues, type CheckIssue } from "./checks.js";
import { correctionMessage, userMessage } from "./context.js";
import { inkGaps, type InkGap } from "./ink-gaps.js";
import { inkCheck, inkIssuesMessage, newPaintIssues, styleContract, type InkCheck } from "./ink-style.js";
import type { ChatMessage, ChatResult, ModelOptions, OllamaClient } from "./ollama.js";
import { applyPlan, parsePlan, PlanError, PLAN_FORMAT, type AppliedStep, type Plan } from "./plan.js";
import { expandScope, scopeMessage, scopeViolations, type ScopeViolation } from "./scope.js";

export type ChatClient = Pick<OllamaClient, "chat">;

export interface SessionConfig {
  model: string;
  think: boolean;
  attempts: number;
  checks: boolean;
  options: ModelOptions;
  // Expanded to descendants when the step starts; every other existing node must stay untouched.
  scope?: string[];
  // Not auto: the paint contract goes with the prompt. Paint issues, and an addition that cannot draw on a blank
  // scene, get one repair, then fail; any other ink gap gets the same repair, then is kept as an inkWarning.
  inkStyle?: InkStyle;
  accent?: Color;
  strictInkGaps?: boolean;
  // Ink styles only, default true: style.knockout over the scene after each kept plan, in the plan's undo step.
  knockouts?: boolean;
  previewPng?: (doc: AnimaDocument, time: number) => Promise<string>;
}

export interface StepHooks {
  signal?: AbortSignal;
  onAttempt?: (attempt: AttemptTrace) => void;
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
  checks?: CheckIssue[];
  checksSkipped?: string;
  outOfScope?: ScopeViolation[];
  paintIssues?: PaintIssue[];
  inkGaps?: InkGap[];
  knockouts?: string[];
  // The plan is kept without knockouts when the pass skips the scene or fails.
  knockoutsSkipped?: string;
  error?: { stage: PlanError["stage"]; message: string; stepIndex?: number; command?: string };
}

export interface StepOutcome {
  context: string;
  attempts: AttemptTrace[];
  applied?: AppliedStep[];
  checkWarnings?: CheckIssue[];
  inkWarnings?: InkGap[];
  cancelled?: true;
}

export class StepError extends Error {
  constructor(
    readonly outcome: StepOutcome,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

// Ollama truncates an overflowing prompt silently; flag attempts that may have lost context.
const CONTEXT_MARGIN = 0.95;

// Cancelling via `signal` stops before the next model call or apply, so the scene is never left mid-plan.
export async function runStep(client: ChatClient, ed: Editor, cfg: SessionConfig, system: string, prompt: string, { signal, onAttempt }: StepHooks = {}): Promise<StepOutcome> {
  const expanded = cfg.scope?.length ? expandScope(ed.doc, cfg.scope) : [];
  const scope = expanded.length ? expanded : undefined;
  const ink = inkCheck(ed.doc, cfg.inkStyle, cfg.accent);
  const context = userMessage(ed, prompt, scope, ink && styleContract(ink.mode, ink.palette));
  const images = cfg.previewPng ? [await cfg.previewPng(ed.doc, ed.state.time)] : undefined;
  let messages: ChatMessage[] = [
    { role: "system", content: system },
    { role: "user", content: context, images },
  ];
  const attempts: AttemptTrace[] = [];
  const cancelled = (): StepOutcome => ({ context, attempts, cancelled: true });
  let limit = cfg.attempts;
  let repaired = false;
  let gapNamed = false;
  for (let n = 1; n <= limit; n++) {
    if (signal?.aborted) return cancelled();
    let reply: ChatResult;
    try {
      reply = await client.chat({ model: cfg.model, messages, format: PLAN_FORMAT, think: cfg.think, options: cfg.options }, signal);
    } catch (err) {
      if (signal?.aborted) return cancelled();
      throw new StepError({ context, attempts }, err);
    }
    if (signal?.aborted) return cancelled();
    const nearContextLimit = (reply.promptTokens ?? 0) + (reply.evalTokens ?? 0) >= cfg.options.num_ctx * CONTEXT_MARGIN;
    const checks: CheckMode = !cfg.checks ? "off" : n < limit ? "reject" : "warn";
    const gaps: CheckMode = gapNamed && !cfg.strictInkGaps ? "warn" : "reject";
    const attempt = { ...applyReply(ed, reply, n, newHistoryKey(), checks, scope, ink && { ...ink, gaps, knockouts: cfg.knockouts !== false }), nearContextLimit };
    attempts.push(attempt);
    onAttempt?.(attempt);
    if (!attempt.error)
      return { context, attempts, applied: attempt.applied, ...(attempt.checks?.length ? { checkWarnings: attempt.checks } : {}), ...(attempt.inkGaps?.length ? { inkWarnings: attempt.inkGaps } : {}) };
    if (attempt.error.stage === "style") {
      const namesGap = !!attempt.inkGaps?.length && !gapNamed;
      if (repaired && !namesGap) return { context, attempts };
      repaired = true;
      if (namesGap) gapNamed = true;
      limit = Math.max(limit, n + 2);
    }
    messages = [...messages, { role: "assistant", content: echoed(reply) }, { role: "user", content: correctionMessage(attempt.error.message) }];
  }
  return { context, attempts };
}

// Unique per attempt so an accepted plan never coalesces into an earlier undo step.
const newHistoryKey = () => `agent-${Math.random().toString(36).slice(2)}`;

function wasCutOff(reply: ChatResult): boolean {
  return reply.doneReason === "length";
}

// A cut-off reply is useless to the model and can fill the context window on the next attempt.
function echoed(reply: ChatResult): string {
  return wasCutOff(reply) ? `(reply cut off after ${reply.evalTokens ?? "?"} tokens; omitted)` : reply.content;
}

// What is kept with a warning and what rolls back: experiments/stage0/README.md#apply-and-retry and #ink-style.
type CheckMode = "off" | "reject" | "warn";

const inkGapHard = (g: InkGap) => g.kind === "empty" && g.blankScene;

function applyReply(ed: Editor, reply: ChatResult, attempt: number, historyKey: string, checks: CheckMode, scope?: string[], ink?: InkCheck & { gaps: CheckMode; knockouts: boolean }): Omit<AttemptTrace, "nearContextLimit"> {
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
  const checked: { checks?: CheckIssue[]; checksSkipped?: string; outOfScope?: ScopeViolation[]; paintIssues?: PaintIssue[]; inkGaps?: InkGap[]; knockouts?: string[]; knockoutsSkipped?: string } = {};
  const verify = (before: AnimaDocument, applied: AppliedStep[]) => {
    if (scope) {
      const outOfScope = scopeViolations(before, ed.doc, scope);
      if (outOfScope.length) {
        checked.outOfScope = outOfScope;
        throw new PlanError("scope", scopeMessage(outOfScope, before, scope));
      }
    }
    if (ink) {
      let issues: PaintIssue[];
      let gaps: InkGap[];
      try {
        issues = newPaintIssues(ink, before, ed.doc);
        gaps = inkGaps(before, ed.doc);
      } catch (err) {
        throw new PlanError("check", `The ink check could not read the scene: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (issues.length) checked.paintIssues = issues;
      if (gaps.length) checked.inkGaps = gaps;
      if (issues.length || gaps.some(inkGapHard) || (gaps.length && ink.gaps === "reject")) throw new PlanError("style", inkIssuesMessage(issues, gaps, ink, applied, ed.doc));
    }
    if (checks === "off") return;
    try {
      checked.checks = sceneIssues(before, ed.doc);
    } catch (err) {
      checked.checksSkipped = err instanceof Error ? err.message : String(err);
      checked.checks = [];
    }
    if (checked.checks.length && checks === "reject") throw new PlanError("check", issuesMessage(checked.checks, ed.doc));
  };
  const accept = (before: AnimaDocument, applied: AppliedStep[]) => {
    verify(before, applied);
    if (!ink?.knockouts || parseColor(ed.doc.background).a < 1) return;
    // A scope leaves every other existing node untouched, knockouts included; new nodes are allowed anywhere.
    const within = scope && [...scope, ...Object.keys(ed.doc.nodes).filter((id) => !before.nodes[id])].filter((id) => ed.doc.nodes[id]);
    if (within && !within.length) return;
    try {
      const { ids, skipped } = ed.execute<{ ids: string[]; skipped?: string }>("style.knockout", within ? { ids: within } : {}, { historyKey });
      if (ids.length) checked.knockouts = ids;
      if (skipped) checked.knockoutsSkipped = skipped;
    } catch (err) {
      checked.knockoutsSkipped = err instanceof Error ? err.message : String(err);
    }
  };
  const { applied, error } = applyPlan(ed, plan, historyKey, checks === "off" && !scope && !ink ? undefined : accept);
  if (!error) return { ...base, plan, applied, ...checked };
  return { ...base, plan, applied, ...checked, error: { stage: error.stage, message: error.message, stepIndex: error.stepIndex, command: error.command } };
}
