import { z } from "zod";
import { parseColor } from "./color.js";
import { solid } from "./doc.js";
import { defineCommand, type CommandDef } from "./editor.js";
import { knockoutCandidates } from "./knockout.js";
import { checkPaintRoles, DEFAULT_ACCENT, INK_MODES, INK_SWATCHES, type InkMode } from "./paint-roles.js";
import { BOIL_MAX, CADENCES, DEFAULT_STYLE, docStyle, SEED_MAX, TONES } from "./style.js";
import type { Cadence, DocStyle, Tone } from "./types.js";

export const styleCommands: CommandDef[] = [
  defineCommand({
    id: "style.set",
    title: "Set style",
    description:
      "The look every preview, render and export draws with; the scene, its colours and its motion stay as authored. " +
      "cadence: frames each drawing holds at doc fps (1 smooth, 2 on twos, 3 on threes), key times unchanged; the camera group keeps moving every frame. " +
      "tone: color; mono (every colour as its grey); ink (black and white, by lightness: fills under 25 % luma black, lighter fills white with a black outline when unstroked; strokes black, except light strokes wider than 8 drawn as a white band outlined in black; text black, no shadows, images black and white). " +
      `boil: line boil, 0 (off) to ${BOIL_MAX}: every shape outline (fill, stroke, ink band and clip mask alike) is redrawn with a smooth wobble of at most this many drawing units, the scene's units inside the camera group, so a small part wobbles as much as a big one and a camera zoom enlarges it with the drawing; camera motion does not change it. ` +
      "The wobble depends on the place in the drawing, so outlines that touch or coincide move together, whatever anchors they are drawn with; a point on or outside the artboard border (0..width, 0..height in drawing units) never moves into the artboard, so full-bleed shapes stay full-bleed. Each drawing gets a new one (every doc frame on ones, every hold on twos or threes), and a drawing shown again (a loop, the same frame) gets the same one; the rest pose (design view, a state-machine state without an animation) is drawing 0. Text and images do not boil; Lottie export keeps the authored outlines and warns. " +
      "seed: whole number choosing the wobble; the same seed, time and settings draw the same frame. " +
      "Omitted fields keep their value; a field set to its default (cadence 1, tone color, boil 0, seed 0) is removed. Returns the style.",
    params: z.strictObject({
      cadence: z
        .number()
        .refine((v) => CADENCES.includes(v as Cadence), { message: "cadence must be 1 (smooth), 2 (on twos) or 3 (on threes)" })
        .optional(),
      tone: z.enum(TONES as [Tone, ...Tone[]]).optional(),
      boil: z
        .number()
        .refine((v) => v >= 0 && v <= BOIL_MAX, { message: `boil must be from 0 (off) to ${BOIL_MAX} drawing units` })
        .optional(),
      seed: z
        .number()
        .refine((v) => Number.isInteger(v) && v >= 0 && v <= SEED_MAX, { message: `seed must be a whole number from 0 to ${SEED_MAX}` })
        .optional(),
    }),
    mutates: true,
    run: ({ doc }, p) => {
      const set = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as DocStyle;
      const style = docStyle({ ...doc, style: { ...doc.style, ...set } });
      const stored = Object.fromEntries(Object.entries(style).filter(([k, v]) => v !== DEFAULT_STYLE[k as keyof DocStyle]));
      if (Object.keys(stored).length) doc.style = stored;
      else delete doc.style;
      return style;
    },
  }),
  defineCommand({
    id: "style.checkPaints",
    title: "Check ink style paints",
    description:
      `Checks what is drawn, at every frame and key midpoint and as the style.set tone renders it, against an ink drawing style's paint roles: strokes and text ink ${INK_SWATCHES.ink}; fills none in strokes, the neutral greys ${INK_SWATCHES.neutral.join("/")} in the shades modes, the accent (default ${DEFAULT_ACCENT}) and its darker variant in the accent modes; the artboard paper ${INK_SWATCHES.paper}; no gradients, blur, shadow, partial opacity or images. Hidden, fully transparent and clip-mask nodes are skipped. ` +
      "Returns {issues: [{kind, nodeId, name, role, paint, at}], notes, frames}; an empty issues list passes. Changes nothing.",
    params: z.strictObject({
      mode: z.enum(Object.keys(INK_MODES) as [InkMode, ...InkMode[]]),
      accent: z.string().optional(),
    }),
    mutates: false,
    run: ({ doc }, p) => {
      const { issues, notes, frames } = checkPaintRoles(doc, p.mode, { accent: p.accent });
      return { issues, notes, frames };
    },
  }),
  defineCommand({
    id: "style.knockout",
    title: "Knock out hidden lines",
    description:
      "Fills with the paper colour (the artboard background) each closed, unfilled, stroked shape that a line of another object shows through, at 25 samples of the active animation; " +
      "a shape that a line of its own object shows through stays see-through. Rule: docs/INK_STYLE_EXPERIMENTS.md#occlusion. " +
      "Skipped: locked shapes or shapes in a locked group, trimmed shapes, shapes with a fill, stroke, trim, opacity or visibility track or in a group with an opacity or visibility track, and every shape when the scene is too large (skipped says why). " +
      "ids: nodes to consider (groups include their descendants), default the whole scene. Returns {ids, paper, skipped?}: the shapes filled; with none, the document and history are untouched.",
    params: z.strictObject({ ids: z.array(z.string()).min(1).optional() }),
    mutates: true,
    run: ({ doc }, p) => {
      if (parseColor(doc.background).a < 1) throw new Error(`style.knockout: the artboard ${doc.background} is not opaque paper, so a knockout cannot hide what is behind it`);
      const { ids, skipped } = knockoutCandidates(doc, p.ids);
      for (const id of ids) doc.nodes[id]!.fill = solid(doc.background);
      return { ids, paper: doc.background, ...(skipped && { skipped }) };
    },
    unchanged: (r) => !r.ids.length,
  }),
];
