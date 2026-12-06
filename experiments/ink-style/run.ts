import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { z } from "zod";
import { OllamaClient, runStep, StepError, styleContract, systemPrompt, type ChatClient, type ChatResult, type SessionConfig, type StepOutcome } from "@raveanima/agent";
import { clone, createDocument, createEditor, exportLottie, exportSvg, walkNodes, type AnimaDocument, type Editor } from "@raveanima/core";
import { readDocument, writeDocument } from "../../packages/headless/src/io.js";
import { previewBase64, writeStepEvidence } from "../stage0/evidence.js";
import { checkDocument, checkSvg, identity, MODES, SWATCHES, type DocCheck, type IdentityCheck, type Mode, type Rule, type SvgCheck } from "./check.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ARTBOARD = { width: 960, height: 540, background: "#ffffff", fps: 24 };

const STYLE: Record<Mode, string> = {
  strokes: "Draw with dark ink strokes only on white paper; no filled regions, no color.",
  "strokes-accent": "Draw with dark ink strokes, leaving most areas unfilled. Use muted terracotta as the only accent color; lighter and darker terracotta are allowed, no grayscale shading.",
  "strokes-shades": "Draw with dark ink strokes and flat grayscale shading, no chromatic colors.",
  "strokes-shades-accent": "Draw with dark ink strokes, flat grayscale shading, and selective muted terracotta accents (only this hue family).",
};

const SUBJECTS = {
  robot: { prompt: "A small friendly robot head with a visor and antenna; move it right and back.", select: /robot|head/i },
  walker: { prompt: "A person walking past a tree, with an arm overlapping the torso and a branch behind the person; animate the arm/leg motion.", select: /person|walker|man|woman|figure|character/i },
  street: { prompt: "A rainy street with a foreground bicycle, distant buildings and a single shop sign; move the camera horizontally (simulate by moving scene groups if needed).", select: /bicycle|bike/i },
} as const;
type Subject = keyof typeof SUBJECTS;

const FOLLOW_UP = "Move the selected object and add a small detail; preserve the established drawing style and existing object identities.";

// Arm p is the product path: the same prompts, with SessionConfig.inkStyle compiling the contract and running the
// paint check and its one repair inside runStep, instead of contract() and --repair.
type Arm = 1 | 2 | "p";

function palette(mode: Mode): string {
  const m = MODES[mode];
  return [`ink ${SWATCHES.ink[0]}`, ...(m.neutral ? [`neutral greys ${SWATCHES.neutral.join(" and ")}`] : []), ...(m.accent ? [`terracotta accents ${SWATCHES.accent.join(" and ")}`] : [])].join(", ");
}

function contract(mode: Mode): string {
  const m = MODES[mode];
  const fills =
    m.neutral && m.accent ? `Fills: flat greys ${SWATCHES.neutral.join("/")} for shading and the accents ${SWATCHES.accent.join("/")} on a few selected regions.`
    : m.neutral ? `Fills: flat greys ${SWATCHES.neutral.join("/")} for shading.`
    : m.accent ? `Fills: only the accents ${SWATCHES.accent.join("/")}, on a few selected regions.`
    : "Fills: none.";
  return `Paint contract (mandatory): the only colours allowed anywhere (fills, strokes, keyframed colours) are ${palette(mode)}. Every stroke uses ink ${SWATCHES.ink[0]}. ${fills} Every other shape and every open path sets "fill": null. No other colours, no white fills, no gradients, no opacity below 1, no blur or shadow. Set the paints on the nodes themselves, not with style.set. Build editable vector nodes (groups, shapes, paths).`;
}

const repairPrompt = (mode: Mode) => `Fix the style: use only ${palette(mode)}; no other colours; unfilled shapes use fill none.`;

const Args = z.object({
  model: z.string({ error: "is required" }).min(1, "is required"),
  out: z.string().default(join(HERE, "out", "smoke")),
  subjects: z.string().default(Object.keys(SUBJECTS).join(",")),
  modes: z.string().default(Object.keys(MODES).join(",")),
  arms: z.string().default("1,2"),
  temperature: z.coerce.number().min(0).default(0),
  seed: z.coerce.number().int().default(42),
  "num-ctx": z.coerce.number().int().positive().default(16384),
  "num-predict": z.coerce.number().int().positive().default(8192),
  attempts: z.coerce.number().int().min(1).default(3),
  vision: z.boolean().default(false),
  repair: z.boolean().default(false),
  "repair-missing": z.boolean().default(false),
  recheck: z.boolean().default(false),
  replay: z.boolean().default(false),
  "strict-ink-gaps": z.boolean().default(false),
  "fresh-repair": z.boolean().default(false),
  ollama: z.string().default("http://127.0.0.1:11434"),
});
type Args = z.infer<typeof Args>;

function parseCli(argv: string[]): Args {
  const str = { type: "string" } as const;
  const { values } = parseArgs({
    args: argv,
    options: { model: str, out: str, subjects: str, modes: str, arms: str, temperature: str, seed: str, "num-ctx": str, "num-predict": str, attempts: str, ollama: str, vision: { type: "boolean" }, repair: { type: "boolean" }, "repair-missing": { type: "boolean" }, recheck: { type: "boolean" }, replay: { type: "boolean" }, "strict-ink-gaps": { type: "boolean" }, "fresh-repair": { type: "boolean" } },
  });
  return Args.parse(values);
}

function pick<T extends string>(list: string, known: readonly T[], flag: string): T[] {
  const ids = list.split(",").map((s) => s.trim());
  const bad = ids.filter((id) => !known.includes(id as T));
  if (bad.length) throw new Error(`--${flag}: unknown ${bad.join(", ")}; known: ${known.join(", ")}`);
  return ids as T[];
}

interface StepRecord {
  id: string;
  prompt: string;
  ok: boolean;
  seconds: number;
  outcome: StepOutcome;
  native?: DocCheck;
  svg?: SvgCheck;
  lottieWarnings?: string[];
  evidenceError?: string;
  files: string[];
}

interface CaseRecord {
  subject: Subject;
  mode: Mode;
  arm: Arm;
  rule: Rule;
  temperature: number;
  seed: number;
  selected?: Subjected;
  steps: StepRecord[];
  identity?: IdentityCheck;
  seconds: number;
}

async function step(client: OllamaClient, ed: Editor, cfg: SessionConfig, system: string, dir: string, id: string, prompt: string, mode: Mode, rule: Rule): Promise<StepRecord> {
  process.stderr.write(`  ${id}\n`);
  const started = performance.now();
  const outcome = await runStep(client, ed, cfg, system, prompt, {
    onAttempt: (a) => process.stderr.write(`    attempt ${a.attempt}: ${(a.latencyMs / 1000).toFixed(0)}s ${a.error ? `rejected (${a.error.stage}) ${a.error.message.slice(0, 160)}` : `applied ${a.applied.length}`}\n`),
  });
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  const ok = outcome.applied !== undefined;
  if (!ok) return { id, prompt, ok, seconds, outcome, files: [] };
  let files: string[];
  let evidenceError: string | undefined;
  try {
    files = await writeStepEvidence(dir, id, ed.doc);
  } catch (err) {
    writeDocument(join(dir, `${id}.anima`), ed.doc);
    files = [`${id}.anima`];
    evidenceError = err instanceof Error ? err.message : String(err);
  }
  const svg = exportSvg(ed.doc, 0);
  writeFileSync(join(dir, `${id}.svg`), svg);
  const lottieWarnings: string[] = [];
  exportLottie(ed.doc, undefined, lottieWarnings);
  return { id, prompt, ok, seconds, outcome, native: safeCheck(ed.doc, mode, rule), svg: checkSvg(svg, mode, rule), lottieWarnings, evidenceError, files: [...files, `${id}.svg`] };
}

// A checker exception fails that prompt instead of aborting the run and losing case.json.
function safeCheck(doc: AnimaDocument, mode: Mode, rule: Rule): DocCheck {
  try {
    return checkDocument(doc, mode, rule);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { palettePass: false, structurePass: false, pass: false, tone: "unknown", frames: 0, issues: [{ kind: "checkError", detail }], notes: [], paints: [], counts: { shapes: 0, unfilled: 0, neutralFills: 0, accentFills: 0 } };
  }
}

// fallback: no node name matched, so the follow-up edits the largest top-level node, which may not be the subject.
interface Subjected {
  id: string;
  name: string;
  fallback?: true;
}

function subjectNode(doc: AnimaDocument, re: RegExp): Subjected | undefined {
  const named: { id: string; name: string; group: boolean }[] = [];
  walkNodes(doc, (n) => re.test(n.name) && named.push({ id: n.id, name: n.name, group: n.type === "group" }));
  const hit = named.find((n) => n.group) ?? named[0];
  if (hit) return { id: hit.id, name: hit.name };
  const size = (id: string): number => {
    const n = doc.nodes[id]!;
    return n.type === "group" ? n.children.reduce((s, c) => s + size(c), 1) : 1;
  };
  const top = [...doc.root].sort((a, b) => size(b) - size(a))[0];
  return top ? { id: top, name: doc.nodes[top]!.name, fallback: true } : undefined;
}

async function repair(client: OllamaClient, from: AnimaDocument, selection: string[], cfg: SessionConfig, system: string, dir: string, id: string, mode: Mode, rule: Rule): Promise<StepRecord> {
  const ed = createEditor(clone(from));
  ed.execute("select.set", { ids: selection });
  return step(client, ed, cfg, system, dir, id, repairPrompt(mode), mode, rule);
}

function sessionConfig(args: Args, temperature: number, seed: number, inkStyle?: Mode): SessionConfig {
  return {
    inkStyle,
    strictInkGaps: args["strict-ink-gaps"],
    freshEmptyRepair: args["fresh-repair"],
    model: args.model,
    think: false,
    attempts: args.attempts,
    checks: true,
    options: { temperature, seed, num_ctx: args["num-ctx"], num_predict: args["num-predict"] },
    previewPng: args.vision ? previewBase64 : undefined,
  };
}

// Repairs prompts that fail only under a newer checker. The selection is the case's subject, not the one at run time.
async function repairMissing(client: OllamaClient, args: Args, out: string): Promise<void> {
  const system = systemPrompt(createEditor(createDocument(ARTBOARD)));
  for (const dir of caseDirs(out)) {
    const c = readCase(dir);
    for (const id of ["initial", "followup"]) {
      const s = c.steps.find((x) => x.id === id);
      if (!s?.ok || s.native!.pass || c.steps.some((x) => x.id === `${id}-repair`)) continue;
      process.stderr.write(`${dir} ${id}\n`);
      const cfg = sessionConfig(args, c.temperature, c.seed);
      c.steps.push(await repair(client, readDocument(join(dir, `${id}.anima`)), c.selected ? [c.selected.id] : [], cfg, system, dir, `${id}-repair`, c.mode, c.rule));
      writeFileSync(join(dir, "case.json"), JSON.stringify(c, null, 2) + "\n");
    }
  }
}

async function runCase(client: OllamaClient, args: Args, dir: string, subject: Subject, mode: Mode, arm: Arm): Promise<CaseRecord> {
  const started = performance.now();
  const rule: Rule = arm === 1 ? "tolerant" : "exact";
  const ed = createEditor(createDocument({ name: `${subject}-${mode}`, ...ARTBOARD }));
  const system = systemPrompt(ed);
  const cfg = sessionConfig(args, args.temperature, args.seed, arm === "p" ? mode : undefined);
  const suffix = arm === 2 ? `\n\n${contract(mode)}` : "";
  const repairing = args.repair && arm !== "p";
  const rec: CaseRecord = { subject, mode, arm, rule, temperature: args.temperature, seed: args.seed, steps: [], seconds: 0 };
  const initial = await step(client, ed, cfg, system, dir, "initial", `${SUBJECTS[subject].prompt} ${STYLE[mode]}${suffix}`, mode, rule);
  rec.steps.push(initial);
  if (initial.ok) {
    const first = clone(ed.doc);
    if (repairing && !initial.native!.pass) rec.steps.push(await repair(client, first, [...ed.state.selection], cfg, system, dir, "initial-repair", mode, rule));
    rec.selected = subjectNode(ed.doc, SUBJECTS[subject].select);
    ed.execute("select.set", { ids: rec.selected ? [rec.selected.id] : [] });
    const follow = await step(client, ed, cfg, system, dir, "followup", `${FOLLOW_UP}${suffix}`, mode, rule);
    rec.steps.push(follow);
    if (follow.ok) {
      rec.identity = identity(first, ed.doc);
      if (repairing && !follow.native!.pass) rec.steps.push(await repair(client, ed.doc, [...ed.state.selection], cfg, system, dir, "followup-repair", mode, rule));
    }
  }
  rec.seconds = Math.round((performance.now() - started) / 1000);
  return rec;
}

function gitCommit(): { commit: string; dirty: boolean } | undefined {
  try {
    const run = (...a: string[]) => execFileSync("git", a, { cwd: HERE, encoding: "utf8" }).trim();
    return { commit: run("rev-parse", "HEAD"), dirty: run("status", "--porcelain", "--untracked-files=no") !== "" };
  } catch {
    return undefined;
  }
}

async function modelDigest(client: OllamaClient, model: string): Promise<string | undefined> {
  const res = await fetch(`${client.base}/api/tags`, { redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Ollama /api/tags failed with HTTP ${res.status}`);
  const tags = (await res.json()) as { models: { name: string; digest: string }[] };
  return tags.models.find((m) => m.name === model)?.digest;
}

const styleRepaired = (s: StepRecord) => s.outcome.attempts.some((a) => a.error?.stage === "style");

function verdict(s?: StepRecord): string {
  if (!s) return "-";
  if (!s.ok) return s.outcome.attempts.at(-1)?.error?.stage === "style" ? "off-style after repair" : "rejected";
  const v = s.native!.pass ? "pass" : [...new Set(s.native!.issues.map((i) => i.kind))].join("+");
  const warned = s.outcome.inkWarnings?.length ? ` (ink warning: ${s.outcome.inkWarnings.map((g) => g.kind).join("+")})` : "";
  const repaired = (styleRepaired(s) ? `${v} after repair` : v) + warned;
  return s.native!.tone === "color" ? repaired : `${repaired} (tone ${s.native!.tone})`;
}

const caseDirs = (out: string) => readdirSync(out, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(out, d.name, "case.json"))).map((d) => join(out, d.name));
const readCase = (dir: string) => JSON.parse(readFileSync(join(dir, "case.json"), "utf8")) as CaseRecord;

// Re-scores saved documents, so a checker change does not need new model runs.
function recheck(out: string): void {
  for (const dir of caseDirs(out)) {
    const c = readCase(dir);
    const doc = (id: string) => readDocument(join(dir, `${id}.anima`));
    for (const s of c.steps.filter((s) => s.ok)) {
      s.native = safeCheck(doc(s.id), c.mode, c.rule);
      s.svg = checkSvg(readFileSync(join(dir, `${s.id}.svg`), "utf8"), c.mode, c.rule);
    }
    if (c.identity) c.identity = identity(doc("initial"), doc("followup"));
    writeFileSync(join(dir, "case.json"), JSON.stringify(c, null, 2) + "\n");
  }
}

function summarize(out: string): string {
  const rows = caseDirs(out)
    .map(readCase)
    .map((c) => {
      const by = (id: string) => c.steps.find((s) => s.id === id);
      const ids = c.identity ? (c.identity.pass ? "ids ok" : `ids: -${c.identity.removed.length} ~${c.identity.reparented.length}`) : "-";
      const id = c.identity && c.selected?.fallback ? `${ids}, fallback subject ${c.selected.id} ${JSON.stringify(c.selected.name)}` : ids;
      return `| ${c.mode} | ${c.arm} | ${c.subject} | t${c.temperature}/s${c.seed} | ${verdict(by("initial"))} | ${verdict(by("initial-repair"))} | ${verdict(by("followup"))} | ${verdict(by("followup-repair"))} | ${id} | ${c.seconds} |`;
    })
    .sort();
  return ["| mode | arm | subject | sampling | initial | repair | follow-up | repair | identity | s |", "|---|---|---|---|---|---|---|---|---|---|", ...rows, "", metrics(out)].join("\n");
}

// First reply: the model's first plan is kept as is and passes. First plan: the first plan that applies (after any
// execution failures) is kept without the style repair and passes. A plan kept with an ink warning passes neither.
function metrics(out: string): string {
  const cases = caseDirs(out).map(readCase);
  const keys = [...new Set(cases.map((c) => `${c.mode} | ${c.arm}`))].sort();
  const rows = keys.map((k) => {
    const group = cases.filter((c) => `${c.mode} | ${c.arm}` === k);
    const steps = group.flatMap((c) => c.steps.filter((s) => s.id === "initial" || s.id === "followup"));
    const kept = steps.filter((s) => s.ok);
    const clean = (s: StepRecord) => s.native!.pass && !s.outcome.inkWarnings?.length;
    const firstReply = kept.filter((s) => clean(s) && s.outcome.attempts.length === 1).length;
    const firstPlan = kept.filter((s) => clean(s) && !styleRepaired(s)).length;
    const afterRepair = kept.filter(clean).length;
    const warned = kept.filter((s) => s.outcome.inkWarnings?.length).length;
    const fallback = group.filter((c) => c.selected?.fallback && c.steps.some((s) => s.id === "followup")).length;
    return `| ${k} | ${group.length * 2} | ${steps.length} | ${kept.length} | ${group.length * 2 - steps.length} | ${firstReply} | ${firstPlan} | ${afterRepair} | ${warned} | ${fallback} |`;
  });
  return ["| mode | arm | intended | attempted | kept | skipped | first reply | first plan | after repair | ink warning | fallback subject |", "|---|---|---|---|---|---|---|---|---|---|---|", ...rows].join("\n");
}

class RepliesExhausted extends Error {}

const describeOutcome = (o: StepOutcome) =>
  o.attempts
    .map((a) => {
      const gaps = a.inkGaps?.length ? `(${a.inkGaps.map((g) => g.kind).join("+")})` : "";
      return a.error ? `${a.error.stage}${gaps}` : `kept${gaps ? ` with warning${gaps}` : ""}`;
    })
    .join(", ");

// Feeds each prompt's saved replies, rejected ones included, to the current runStep from the scene the prompt started
// from; the follow-up starts from the recorded initial document even when the replay changes the initial.
async function replay(args: Args, out: string): Promise<string> {
  const rows: string[] = [];
  for (const dir of caseDirs(out)) {
    const c = readCase(dir);
    let initialChanged = false;
    for (const s of c.steps.filter((x) => x.id === "initial" || x.id === "followup")) {
      const ed = createEditor(s.id === "initial" ? createDocument({ name: `${c.subject}-${c.mode}`, ...ARTBOARD }) : readDocument(join(dir, "initial.anima")));
      if (s.id === "followup") ed.execute("select.set", { ids: c.selected ? [c.selected.id] : [] });
      const saved: ChatResult[] = s.outcome.attempts.map((a) => ({ content: a.raw, latencyMs: a.latencyMs, doneReason: a.doneReason, promptTokens: a.promptTokens, evalTokens: a.evalTokens }));
      const client: ChatClient = {
        chat: async () => {
          const next = saved.shift();
          if (!next) throw new RepliesExhausted();
          return next;
        },
      };
      let outcome: StepOutcome;
      let exhausted = false;
      try {
        outcome = await runStep(client, ed, sessionConfig(args, c.temperature, c.seed, c.arm === "p" ? c.mode : undefined), "", s.prompt);
      } catch (err) {
        if (!(err instanceof StepError && err.cause instanceof RepliesExhausted)) throw err;
        outcome = err.outcome;
        exhausted = true;
      }
      const score = (o: StepOutcome, doc: () => AnimaDocument) => (o.applied ? ` [${safeCheck(doc(), c.mode, c.rule).pass ? "pass" : "fail"}]` : "");
      const recorded = describeOutcome(s.outcome) + score(s.outcome, () => readDocument(join(dir, `${s.id}.anima`)));
      const replayed = describeOutcome(outcome) + (exhausted ? ", needs a new reply" : "") + score(outcome, () => ed.doc);
      const changed = recorded !== replayed;
      if (s.id === "initial") initialChanged = changed;
      const rerun = exhausted || (s.id === "followup" && initialChanged);
      if (changed || rerun) rows.push(`| ${c.subject} | ${c.mode} | ${c.arm} | t${c.temperature}/s${c.seed} | ${s.id} | ${recorded} | ${replayed} | ${rerun ? "yes" : "no"} |`);
    }
  }
  return ["| subject | mode | arm | sampling | prompt | recorded | replayed | rerun |", "|---|---|---|---|---|---|---|---|", ...rows.sort()].join("\n");
}

async function main(): Promise<void> {
  const args = parseCli(process.argv.slice(2));
  const subjects = pick(args.subjects, Object.keys(SUBJECTS) as Subject[], "subjects");
  const modes = pick(args.modes, Object.keys(MODES) as Mode[], "modes");
  const arms = pick(args.arms, ["1", "2", "p"], "arms").map((a) => (a === "p" ? a : Number(a))) as Arm[];
  const client = new OllamaClient(args.ollama);
  const out = resolve(args.out);
  if (args.replay) {
    process.stdout.write((await replay(args, out)) + "\n");
    return;
  }
  if (args.recheck) {
    recheck(out);
    process.stdout.write(summarize(out) + "\n");
    return;
  }
  if (args["repair-missing"]) {
    await repairMissing(client, args, out);
    process.stdout.write(summarize(out) + "\n");
    return;
  }
  mkdirSync(out, { recursive: true });
  const system = systemPrompt(createEditor(createDocument(ARTBOARD)));
  writeFileSync(join(out, "system-prompt.txt"), system);
  const meta = { startedAt: new Date().toISOString(), source: gitCommit(), model: args.model, digest: await modelDigest(client, args.model), ollama: await client.version(), args, systemPromptChars: system.length, artboard: ARTBOARD, contracts: Object.fromEntries(modes.map((m) => [m, contract(m)])), productContracts: Object.fromEntries(modes.map((m) => [m, styleContract(m, SWATCHES)])) };
  writeFileSync(join(out, `run-t${args.temperature}-s${args.seed}.json`), JSON.stringify(meta, null, 2) + "\n");
  for (const subject of subjects)
    for (const mode of modes)
      for (const arm of arms) {
        const dir = join(out, `${subject}-${mode}-a${arm}-t${args.temperature}-s${args.seed}`);
        if (existsSync(join(dir, "case.json"))) continue;
        mkdirSync(dir, { recursive: true });
        process.stderr.write(`${subject} ${mode} arm ${arm}\n`);
        const rec = await runCase(client, args, dir, subject, mode, arm);
        writeFileSync(join(dir, "case.json"), JSON.stringify(rec, null, 2) + "\n");
      }
  process.stdout.write(summarize(out) + "\n");
}

main().catch((err: unknown) => {
  process.stderr.write(`ink-style: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
