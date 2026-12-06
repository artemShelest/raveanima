import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { loadImage } from "@napi-rs/canvas";
import { z } from "zod";
import { OllamaClient, type ChatMessage, type ChatResult } from "@raveanima/agent";
import { clone, createEditor, type AnimaDocument } from "@raveanima/core";
import { readDocument, writeDocument } from "../../packages/headless/src/io.js";
import { renderContactSheet } from "../../packages/headless/src/render.js";
import { applyRecognition, assertVectorOnly, step } from "./gate.js";
import { Mapping, MAPPING_FORMAT, translate } from "./regroup.js";
import { overlappingPairs, pixelDiff, rasterize, recognitionSheet, type RecognitionSheet } from "./sheet.js";
import { animateSmoke } from "./smoke.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));

const USAGE = `Usage: npx tsx experiments/stage4/recognize.ts --doc file.anima [--reference ref.png] [--model gemma4:31b-it-q4_K_M]
  [--out dir] [--mapping raw.txt] [--ollama http://127.0.0.1:11434] [--temperature 0] [--seed 42] [--num-ctx 16384] [--num-predict 4096] [--think]`;

const Args = z.object({
  doc: z.string({ error: "is required" }).min(1, "is required"),
  reference: z.string().optional(),
  model: z.string().default("gemma4:31b-it-q4_K_M"),
  out: z.string().optional(),
  mapping: z.string().optional(),
  ollama: z.string().default("http://127.0.0.1:11434"),
  temperature: z.coerce.number().min(0).default(0),
  seed: z.coerce.number().int().default(42),
  "num-ctx": z.coerce.number().int().positive().default(16384),
  "num-predict": z.coerce.number().int().positive().default(4096),
  think: z.boolean().default(false),
});
type Args = z.infer<typeof Args>;

const SYSTEM = `You recognise the parts of a vector drawing so that it can be animated. The drawing is made of shape
nodes, each with a number (its label). The images are described in the message. The numbered image fills every
shape node with its own flat colour and puts its label on a dark tag; for small nodes a dot and a line lead from
the node to the tag. Its grid lines every 100 units are labelled in document coordinates: x to the right, y down,
origin at the top left; one image pixel is one document unit.

The message lists every node: label, name, type, parent group, draw order (0 is drawn first, at the back),
bounds [x, y, width, height] in document coordinates, fill, stroke colour and width, contour count, and visible
pixels in the numbered image (0 means fully hidden behind other nodes).

Reply with JSON:
- parts: every object in the drawing and every independently movable part of it.
  - name: short lowercase name of what it depicts.
  - members: labels of the nodes that belong directly to this part (outline, fill and details drawn on it).
  - parent: name of the enclosing part, or "" for a top-level object. Features that move with a part are its child
    parts (an eye inside a head).
  - pivot: {"x","y"} in document coordinates, the point the part rotates about: the joint where it attaches to
    its parent (the base of a tail, a neck, a hip or shoulder); for a top-level object, where it rests on the ground.
  - note: what you are unsure about, or "".
- flags: problems that grouping cannot fix, each with kind, labels and a short note:
  fused (one node draws several parts, such as one outline around everything), missing (a part has no node of its
  own, or hidden geometry will show when it moves), occluded (a node is mostly hidden), split (one part is drawn
  by many nodes), other.

Rules:
- Use only labels from the list; each label at most once across all parts. Nodes that belong to no object (a
  background) are left out.
- Grouping must not change what is in front. If a node that overlaps a part is drawn between two of the part's
  members (with its child parts), and does not belong to the part, the part is rejected. When parts interleave
  (a far limb behind the body and a near limb in front of it), make separate parts.`;

interface ImageInput {
  role: string;
  file: string;
  width: number;
  height: number;
  bytes: number;
  base64: string;
}

function parseCli(argv: string[]): Args {
  const options = Object.fromEntries(["doc", "reference", "model", "out", "mapping", "ollama", "temperature", "seed", "num-ctx", "num-predict"].map((k) => [k, { type: "string" as const }]));
  const { values } = parseArgs({ args: argv, options: { ...options, think: { type: "boolean" } } });
  const res = Args.safeParse(values);
  if (!res.success) throw new Error(`${res.error.issues.map((i) => `--${i.path.join(".")}: ${i.message}`).join("; ")}\n${USAGE}`);
  return res.data;
}

function gitCommit(): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: HERE, encoding: "utf8" }).trim();
  } catch {
    return undefined;
  }
}

function userMessage(doc: AnimaDocument, sheet: RecognitionSheet, images: ImageInput[]): string {
  const described = images.map((img, i) => `Image ${i + 1}: ${img.role} (${img.width}x${img.height}).`).join("\n");
  const node = (l: RecognitionSheet["leaves"][number]) =>
    JSON.stringify({ label: l.label, name: l.name, type: l.type, parent: l.parent, order: l.order, bounds: l.bounds, fill: l.fill, stroke: l.stroke, contours: l.contours, visiblePx: l.visiblePx });
  const groups = sheet.groups.map((g) => JSON.stringify({ id: g.id, name: g.name, parent: g.parent, labels: g.labels }));
  return [
    described,
    `Document: ${doc.width}x${doc.height}.`,
    `Nodes (${sheet.leaves.length}):`,
    ...sheet.leaves.map(node),
    groups.length ? `Existing groups (labels of the nodes inside):\n${groups.join("\n")}` : "Existing groups: none.",
    "Map the nodes to parts.",
  ].join("\n");
}

async function modelDigest(client: OllamaClient, model: string): Promise<string | undefined> {
  const res = await fetch(`${client.base}/api/tags`, { redirect: "error" });
  if (!res.ok) throw new Error(`Ollama /api/tags failed with HTTP ${res.status}`);
  const tags = z.object({ models: z.array(z.object({ name: z.string(), digest: z.string() })) }).parse(await res.json());
  return tags.models.find((m) => m.name === model)?.digest;
}

async function imageInput(role: string, file: string, png: Buffer): Promise<ImageInput> {
  const img = await loadImage(png);
  return { role, file, width: img.width, height: img.height, bytes: png.length, base64: png.toString("base64") };
}

function parseMapping(raw: string): { mapping?: Mapping; error?: string } {
  try {
    const res = Mapping.safeParse(JSON.parse(raw));
    return res.success ? { mapping: res.data } : { error: res.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  } catch (err) {
    return { error: `not JSON: ${(err as Error).message}` };
  }
}

function reopen(path: string, doc: AnimaDocument, times: number[]): { equalDocument: boolean; equalRenders: boolean } {
  writeDocument(path, doc);
  const back = readDocument(path);
  const equalRenders = times.every((t) => pixelDiff(rasterize(doc, t), rasterize(back, t), 0).differing === 0);
  return { equalDocument: isDeepStrictEqual(back, doc), equalRenders };
}

async function ask(args: Args, metrics: Record<string, unknown>, user: string, images: ImageInput[]): Promise<string> {
  const client = new OllamaClient(args.ollama);
  const caps = await client.capabilities(args.model);
  if (!caps.includes("vision")) throw new Error(`model "${args.model}" has no vision capability (it has: ${caps.join(", ")})`);
  const options = { temperature: args.temperature, seed: args.seed, num_ctx: args["num-ctx"], num_predict: args["num-predict"] };
  metrics.ollama = { url: client.base, version: await client.version(), digest: await modelDigest(client, args.model), capabilities: caps };
  metrics.settings = { ...options, think: args.think, format: "MAPPING_FORMAT" };
  metrics.prompt = { systemChars: SYSTEM.length, userChars: user.length, images: images.map(({ base64: _, ...rest }) => rest) };
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM },
    { role: "user", content: user, images: images.map((i) => i.base64) },
  ];
  const reply: ChatResult = await client.chat({ model: args.model, messages, format: MAPPING_FORMAT, think: args.think, options });
  const { content, thinking, ...timing } = reply;
  metrics.response = { ...timing, chars: content.length, thinkingChars: thinking?.length };
  if (thinking) metrics.thinking = thinking;
  if ((timing.promptTokens ?? 0) >= options.num_ctx) throw new Error(`prompt used ${timing.promptTokens} tokens, at --num-ctx ${options.num_ctx}: Ollama truncated it; raise --num-ctx`);
  return content;
}

// Grouping a node with the last one lifts it over every later node; one that overlaps it must then restack.
function drill(doc: AnimaDocument, order: string[], overlaps: Set<string>): { plan: string; error?: string; unchangedOnReject?: boolean } | { skipped: string } {
  const last = order.at(-1)!;
  const pair = [...overlaps].map((k) => k.split(" ")).find(([, b]) => b !== last);
  if (!pair) return { skipped: "no overlapping pair below the last node" };
  const plan = `group ${pair[0]} with ${last}, lifting it over ${pair[1]}`;
  const v = applyRecognition(createEditor(clone(doc)), { steps: [step("node.group", { ids: [pair[0]!, last], name: "drill" })] }, overlaps);
  if (v.ok || !v.unchangedOnReject) throw new Error(`drill (${plan}) was ${v.ok ? "accepted" : "rejected without restoring the document"}`);
  return { plan, error: v.error, unchangedOnReject: v.unchangedOnReject };
}

async function main(): Promise<void> {
  const args = parseCli(process.argv.slice(2));
  const doc = readDocument(args.doc);
  assertVectorOnly(doc);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = resolve(args.out ?? join(HERE, "out", `recognize-${args.model.replace(/[^\w.-]+/g, "-")}-${basename(dirname(resolve(args.doc)))}-${stamp}`));
  if (existsSync(out) && readdirSync(out).length) throw new Error(`--out ${out} is not empty`);
  mkdirSync(out, { recursive: true });
  const file = (name: string) => join(out, name);
  const metrics: Record<string, unknown> = { doc: args.doc, reference: args.reference, model: args.model, commit: gitCommit(), startedAt: new Date().toISOString() };
  const save = () => writeFileSync(file("metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);

  const t0 = performance.now();
  const sheet = recognitionSheet(doc);
  metrics.sheetMs = Math.round(performance.now() - t0);
  writeFileSync(file("before.png"), sheet.normal.png());
  writeFileSync(file("numbered.png"), sheet.numbered.png());
  writeFileSync(file("nodes.json"), `${JSON.stringify({ leaves: sheet.leaves, groups: sheet.groups }, null, 2)}\n`);
  const images = [
    ...(args.reference ? [await imageInput("the reference picture the drawing was made from", args.reference, readFileSync(args.reference))] : []),
    await imageInput("the drawing as rendered", "before.png", sheet.normal.png()),
    await imageInput("the numbered image", "numbered.png", sheet.numbered.png()),
  ];
  const user = userMessage(doc, sheet, images);
  writeFileSync(file("system-prompt.txt"), SYSTEM);
  writeFileSync(file("user-prompt.txt"), user);

  const content = args.mapping ? readFileSync(args.mapping, "utf8") : await ask(args, metrics, user, images);
  writeFileSync(file("raw.txt"), content);
  const parsed = parseMapping(content);
  if (!parsed.mapping) {
    metrics.mappingError = parsed.error;
    save();
    throw new Error(`model reply rejected: ${parsed.error}`);
  }
  metrics.flags = parsed.mapping.flags;
  writeFileSync(file("mapping.json"), `${JSON.stringify(parsed.mapping, null, 2)}\n`);

  const overlaps = overlappingPairs(doc);
  metrics.overlappingPairs = overlaps.size;
  metrics.drill = drill(doc, sheet.leaves.map((l) => l.id), overlaps);
  const ed = createEditor(clone(doc));

  const translation = translate(doc, parsed.mapping, sheet.leaves, overlaps);
  writeFileSync(file("plan.json"), `${JSON.stringify(translation.plan, null, 2)}\n`);
  const validation = applyRecognition(ed, translation.plan, overlaps);
  metrics.recognition = { parts: translation.parts, rejections: translation.rejections, validation };
  writeFileSync(file("validation.json"), `${JSON.stringify({ rejections: translation.rejections, flags: parsed.mapping.flags, validation, drill: metrics.drill }, null, 2)}\n`);
  save();
  if (!validation.ok) throw new Error(`plan rejected: ${validation.error}`);
  writeFileSync(file("after.png"), rasterize(ed.doc).png());
  metrics.recognizedReopen = reopen(file("recognized.anima"), ed.doc, [0]);

  const smoke = animateSmoke(ed.doc, translation.parts);
  writeFileSync(file("contact.png"), await renderContactSheet(smoke.doc, { frames: smoke.sampleTimes.length, cell: 400 }));
  metrics.smoke = { tail: smoke.tail, head: smoke.head, sampleTimes: smoke.sampleTimes, reopen: reopen(file("animated.anima"), smoke.doc, smoke.sampleTimes) };
  metrics.finishedAt = new Date().toISOString();
  save();
  const summary = { out, latencyMs: (metrics.response as { latencyMs?: number } | undefined)?.latencyMs, parts: translation.parts.map((p) => p.name), rejections: translation.rejections.length, smoke: { tail: smoke.tail, head: smoke.head } };
  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`recognize: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
