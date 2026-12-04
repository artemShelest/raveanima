import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { clone, type Editor } from "../../packages/core/src/index.js";
import { ALLOWED_COMMANDS } from "./context.js";

const REF = /^[A-Za-z_][\w-]*$/;

const PlanStep = z.strictObject({
  command: z.enum(ALLOWED_COMMANDS),
  ref: z
    .union([z.literal(""), z.string().regex(REF, 'ref must be "" or a plain name like tail or cat_head')])
    .optional()
    .transform((r) => r || undefined),
  params: z.record(z.string(), z.unknown()),
});

const Plan = z.strictObject({ steps: z.array(PlanStep).min(1) });

export type Plan = z.infer<typeof Plan>;

export const PLAN_FORMAT = {
  type: "object",
  properties: {
    steps: {
      type: "array",
      items: {
        type: "object",
        properties: { command: { type: "string", enum: ALLOWED_COMMANDS }, ref: { type: "string" }, params: { type: "object" } },
        // Constrained decoding tends to drop optional keys, so ref is required and "" means none.
        required: ["command", "ref", "params"],
      },
    },
  },
  required: ["steps"],
};

export class PlanError extends Error {
  constructor(
    readonly stage: "parse" | "validate" | "execute",
    message: string,
    readonly stepIndex?: number,
    readonly command?: string,
  ) {
    super(message);
  }
}

export function parsePlan(raw: string): Plan {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new PlanError("parse", `Reply is not valid JSON (${(err as Error).message}).`);
  }
  const res = Plan.safeParse(json);
  if (!res.success) {
    const issues = res.error.issues.map((i) => `${i.path.join(".") || "plan"}: ${i.message}`).join("; ");
    throw new PlanError("validate", `Plan does not match the format. ${issues}`);
  }
  return res.data;
}

export interface AppliedStep {
  index: number;
  command: string;
  ref?: string;
  params: unknown;
  id?: string;
}

export function resolveRefs(value: unknown, refs: ReadonlyMap<string, string>): unknown {
  if (typeof value === "string" && value.startsWith("$") && REF.test(value.slice(1))) {
    const id = refs.get(value.slice(1));
    if (!id) throw new Error(`unknown ref "${value}"; bind it first with "ref":"${value.slice(1)}" on an earlier step (known: ${[...refs.keys()].join(", ") || "none"})`);
    return id;
  }
  if (Array.isArray(value)) return value.map((v) => resolveRefs(v, refs));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveRefs(v, refs)]));
  return value;
}

function resultId(result: unknown): string | undefined {
  const id = (result as { id?: unknown } | null)?.id;
  return typeof id === "string" ? id : undefined;
}

function runSteps(ed: Editor, plan: Plan, historyKey: string, applied: AppliedStep[]): void {
  const refs = new Map<string, string>();
  plan.steps.forEach((step, index) => {
    try {
      if (step.ref && refs.has(step.ref)) throw new Error(`ref "${step.ref}" is already bound to ${refs.get(step.ref)}`);
      const params = resolveRefs(step.params, refs);
      const id = resultId(ed.execute(step.command, params, { historyKey }));
      if (step.ref && !id) throw new Error(`${step.command} returns no id, so "ref":"${step.ref}" cannot bind`);
      if (step.ref && id) refs.set(step.ref, id);
      applied.push({ index, command: step.command, ref: step.ref, params, id });
    } catch (err) {
      throw new PlanError("execute", `step ${index} (${step.command}) failed: ${(err as Error).message}`, index, step.command);
    }
  });
}

export function applyPlan(ed: Editor, plan: Plan, historyKey: string): { applied: AppliedStep[]; error?: PlanError } {
  const before = { doc: clone(ed.doc), selection: [...ed.state.selection], undo: ed.history().undo };
  const applied: AppliedStep[] = [];
  try {
    runSteps(ed, plan, historyKey, applied);
    return { applied };
  } catch (err) {
    if (applied.some((s) => ed.command(s.command).mutates)) ed.undo();
    const restored = isDeepStrictEqual(ed.doc, before.doc) && isDeepStrictEqual(ed.state.selection, before.selection) && isDeepStrictEqual(ed.history().undo, before.undo);
    if (!restored) throw new Error(`Rollback did not restore the pre-plan state after: ${(err as Error).message}`);
    return { applied, error: err as PlanError };
  }
}
