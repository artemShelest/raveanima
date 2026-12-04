import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { clone, type AnimaDocument, type Editor } from "../../packages/core/src/index.js";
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
      minItems: 1,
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
    readonly stage: "parse" | "validate" | "execute" | "check",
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

const PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const hasSrc = (value: unknown): boolean =>
  value === "src" ||
  (Array.isArray(value) ? value.some(hasSrc) : !!value && typeof value === "object" && Object.entries(value).some(([k, v]) => k === "src" || hasSrc(v)));

const hasPrototypeKey = (value: unknown): boolean =>
  (typeof value === "string" && value.split(".").some((s) => PROTOTYPE_KEYS.has(s))) ||
  (Array.isArray(value) ? value.some(hasPrototypeKey) : !!value && typeof value === "object" && Object.entries(value).some(([k, v]) => PROTOTYPE_KEYS.has(k) || hasPrototypeKey(v)));

// The headless renderer loads image src from files and URLs, and core getProp/setProp walk inherited keys,
// so model output must never set an image source or name a prototype member.
function assertSafeStep(step: Plan["steps"][number]): void {
  if (step.command === "node.add" && step.params.type === "image") throw new Error("image nodes are not allowed; draw with shapes and paths");
  if (hasSrc(step.params)) throw new Error('"src" is not allowed; image sources cannot be set');
  if (hasPrototypeKey(step.params)) throw new Error('"__proto__", "constructor" and "prototype" are not allowed in keys or property paths');
}

function runSteps(ed: Editor, plan: Plan, historyKey: string, applied: AppliedStep[]): void {
  const refs = new Map<string, string>();
  plan.steps.forEach((step, index) => {
    try {
      if (step.ref && refs.has(step.ref)) throw new Error(`ref "${step.ref}" is already bound to ${refs.get(step.ref)}`);
      assertSafeStep(step);
      const params = resolveRefs(step.params, refs);
      const id = resultId(ed.execute(step.command, params, { historyKey }));
      applied.push({ index, command: step.command, ref: step.ref, params, id });
      if (step.ref && !id) throw new Error(`${step.command} returns no id, so "ref":"${step.ref}" cannot bind`);
      if (step.ref && id) refs.set(step.ref, id);
    } catch (err) {
      throw new PlanError("execute", `step ${index} (${step.command}) failed: ${(err as Error).message}`, index, step.command);
    }
  });
}

// `accept` runs after every step succeeded; a PlanError it throws rolls the plan back like a failed step.
export function applyPlan(ed: Editor, plan: Plan, historyKey: string, accept?: (before: AnimaDocument) => void): { applied: AppliedStep[]; error?: PlanError } {
  const before = { doc: clone(ed.doc), selection: [...ed.state.selection], undo: ed.history().undo };
  const applied: AppliedStep[] = [];
  try {
    runSteps(ed, plan, historyKey, applied);
    accept?.(before.doc);
    return { applied };
  } catch (err) {
    if (!isDeepStrictEqual(ed.history().undo, before.undo)) ed.undo();
    const restored = isDeepStrictEqual(ed.doc, before.doc) && isDeepStrictEqual(ed.state.selection, before.selection) && isDeepStrictEqual(ed.history().undo, before.undo);
    if (!restored) throw new Error(`Rollback did not restore the pre-plan state after: ${(err as Error).message}`);
    return { applied, error: err as PlanError };
  }
}
