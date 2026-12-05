import { z } from "zod";
import { defineCommand, type CommandDef } from "./editor.js";
import { CADENCES, docStyle, TONES } from "./style.js";
import type { Cadence, Tone } from "./types.js";

export const styleCommands: CommandDef[] = [
  defineCommand({
    id: "style.set",
    title: "Set style",
    description:
      "The look every preview, render and export draws with; the scene, its colours and its motion stay as authored. " +
      "cadence: frames each drawing holds at doc fps (1 smooth, 2 on twos, 3 on threes), key times unchanged; the camera group keeps moving every frame. " +
      "tone: color; mono (every colour as its grey); ink (black and white, by lightness: fills under 25 % luma black, lighter fills white with a black outline when unstroked; strokes black, except light strokes wider than 8 drawn as a white band outlined in black; text black, no shadows, images black and white). " +
      "Omitted fields keep their value. Returns the style.",
    params: z.strictObject({
      cadence: z
        .number()
        .refine((v) => CADENCES.includes(v as Cadence), { message: "cadence must be 1 (smooth), 2 (on twos) or 3 (on threes)" })
        .optional(),
      tone: z.enum(TONES as [Tone, ...Tone[]]).optional(),
    }),
    mutates: true,
    run: ({ doc }, p) => {
      const style = docStyle({ ...doc, style: { ...doc.style, ...(p.cadence !== undefined && { cadence: p.cadence as Cadence }), ...(p.tone && { tone: p.tone }) } });
      if (style.cadence === 1 && style.tone === "color") delete doc.style;
      else doc.style = style;
      return style;
    },
  }),
];
