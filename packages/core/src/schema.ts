import { z } from "zod";
import { isColor } from "./color.js";
import { isEase } from "./easing.js";

export const ColorSchema = z.string().refine(isColor, { message: "Colour must be #rgb, #rgba, #rrggbb or #rrggbbaa" });
const Num = z.number().finite();
const Vec = z.object({ x: Num, y: Num });
const Stop = z.object({ offset: Num, color: ColorSchema });

// Discriminated, so a bad gradient reports its own missing field rather than every option's type mismatch.
export const PaintSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("solid"), color: ColorSchema }),
  z.object({ type: z.literal("linear"), from: Vec, to: Vec, stops: z.array(Stop).min(1) }),
  z.object({ type: z.literal("radial"), center: Vec, radius: Num, stops: z.array(Stop).min(1) }),
]);

const solid = (color: string) => ({ type: "solid" as const, color });

// zod reports a union no option accepts as "Invalid input"; name the accepted shapes and the first issue inside an
// option, skipping the options whose type does not match at all.
function shapeError(expected: string): z.core.$ZodErrorMap {
  return (iss) => {
    if (iss.code !== "invalid_union") return undefined;
    const detail = iss.errors.flat().find((i) => i.path.length > 0 || (i.code !== "invalid_type" && i.code !== "invalid_union"));
    if (!detail) return `expects ${expected}`;
    return `expects ${expected} (${detail.path.length ? `${detail.path.join(".")}: ` : ""}${detail.message})`;
  };
}

// Solid shorthands "#hex" and {color}. {color} is strict and refuses "type", so it never shadows a typed paint
// or its error. Stored as PaintSchema.
export const PaintInput = z
  .union([PaintSchema, ColorSchema, z.null(), z.strictObject({ color: ColorSchema, type: z.never().optional() })], {
    error: shapeError('"#hex", null, {color:"#hex"}, {type:"solid",color}, {type:"linear",from,to,stops:[{offset,color}]} or {type:"radial",center,radius,stops}'),
  })
  .transform((v) => (v === null ? { type: "none" as const } : typeof v === "string" ? solid(v) : "type" in v ? v : solid(v.color)));

export const PathPointSchema = z.object({
  x: Num,
  y: Num,
  inX: Num.default(0),
  inY: Num.default(0),
  outX: Num.default(0),
  outY: Num.default(0),
});

export const TransformPatch = z.strictObject({
  x: Num.optional(),
  y: Num.optional(),
  rotation: Num.optional(),
  scaleX: Num.optional(),
  scaleY: Num.optional(),
  originX: Num.optional(),
  originY: Num.optional(),
});

// {color} stands for {paint: {type:"solid", color}}; both at once is ambiguous and rejected.
export const StrokePatch = z.union(
  [
    z.null(),
    ColorSchema,
    z
      .strictObject({
        paint: PaintInput.optional(),
        color: ColorSchema.optional(),
        width: Num.min(0).optional(),
        join: z.enum(["miter", "round", "bevel"]).optional(),
        cap: z.enum(["butt", "round", "square"]).optional(),
      })
      .refine((v) => v.paint === undefined || v.color === undefined, { message: "give paint or color, not both" })
      .transform(({ color, ...rest }) => (color === undefined ? rest : { ...rest, paint: solid(color) })),
  ],
  { error: shapeError('"#hex", null or {paint, width, join, cap} with paint as for fill, or {color:"#hex", width, join, cap}') },
);

export const ShadowPatch = z.union([
  z.null(),
  z.strictObject({ color: ColorSchema.optional(), x: Num.optional(), y: Num.optional(), blur: Num.min(0).optional() }),
]);

const ContourSchema = z.object({ points: z.array(PathPointSchema), closed: z.boolean().default(true) });

/** Every editable node field. Fields that do not apply to the node type are rejected at run time. */
export const NodePatch = z.strictObject({
  name: z.string().optional(),
  visible: z.boolean().optional(),
  locked: z.boolean().optional(),
  opacity: Num.min(0).max(1).optional(),
  transform: TransformPatch.optional(),
  fill: PaintInput.optional(),
  stroke: StrokePatch.optional(),
  width: Num.min(0).optional(),
  height: Num.min(0).optional(),
  cornerRadius: Num.min(0).optional(),
  radius: Num.min(0).optional(),
  innerRadius: Num.min(0).optional(),
  sides: z.number().int().min(3).optional(),
  points: z.union([z.number().int().min(2), z.array(PathPointSchema)]).optional(),
  closed: z.boolean().optional(),
  subpaths: z.array(ContourSchema).optional(),
  fillRule: z.enum(["nonzero", "evenodd"]).optional(),
  blur: Num.min(0).optional(),
  shadow: ShadowPatch.optional(),
  clip: z.boolean().optional(),
  trimStart: Num.min(0).max(1).optional(),
  trimEnd: Num.min(0).max(1).optional(),
  trimOffset: Num.optional(),
  text: z.string().optional(),
  fontFamily: z.string().min(1).optional(),
  fontSize: Num.positive().optional(),
  fontWeight: z.number().int().min(100).max(1000).optional(),
  lineHeight: Num.positive().optional(),
  letterSpacing: Num.optional(),
  align: z.enum(["left", "center", "right"]).optional(),
  src: z.string().optional(),
});
export type NodePatchInput = z.input<typeof NodePatch>;

export const EaseSchema = z.custom<import("./types.js").Ease>(isEase, {
  message: 'Ease must be linear, hold, easeIn, easeOut, easeInOut, backIn, backOut, backInOut or {"cubic":[x1,y1,x2,y2]}',
});

export const NODE_TYPES = ["group", "rect", "ellipse", "polygon", "star", "path", "text", "image"] as const;
