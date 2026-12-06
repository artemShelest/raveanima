import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createEditor, type PathPoint } from "@raveanima/core";
import { writeDocument } from "../../packages/headless/src/io.js";
import { renderPng } from "../../packages/headless/src/render.js";

const FIXTURES = fileURLToPath(new URL("fixtures/", import.meta.url));
const REFERENCE_LONG_SIDE = 1024;

const INK = "#2b2118";
const FUR = "#f29a3f";
const FUR_FAR = "#d97a26";
const PINK = "#f4a7a3";
const outline = { paint: { type: "solid", color: INK }, width: 6, join: "round", cap: "round" } as const;

const p = (x: number, y: number, inX = 0, inY = 0, outX = 0, outY = 0): PathPoint => ({ x, y, inX, inY, outX, outY });

const editor = createEditor();
editor.execute("doc.new", { name: "Cat", width: 1200, height: 800, background: "#f4efe6" });
const add = (type: string, props: Record<string, unknown>) => editor.execute("node.add", { type, props, select: false });
const leg = (x: number, fill: string) => add("rect", { width: 58, height: 190, cornerRadius: 28, fill, stroke: outline, transform: { x, y: 560 } });
const ear = (x: number, fill: string) =>
  add("path", { points: [p(-50, 40), p(0, -60), p(50, 40)], closed: true, fill, stroke: outline, transform: { x, y: 190 } });

add("path", {
  points: [p(10, 30, 0, 0, -60, 10), p(-95, -50, 0, 50, 0, -60), p(-60, -200, -30, 20, 15, -12), p(-28, -205, -5, -8, 5, 10), p(-40, -180, 10, -10, -12, 15), p(-55, -50, 0, -50, 0, 30), p(10, -15, -40, 0, 0, 0)],
  closed: true,
  fill: FUR,
  stroke: outline,
  transform: { x: 300, y: 430 },
});
leg(400, FUR_FAR);
leg(700, FUR_FAR);
add("ellipse", { width: 560, height: 270, fill: FUR, stroke: outline, transform: { x: 560, y: 440 } });
leg(460, FUR);
leg(760, FUR);
ear(800, FUR_FAR);
ear(910, FUR);
add("path", { points: [p(-22, 18), p(0, -26), p(22, 18)], closed: true, fill: PINK, stroke: null, transform: { x: 910, y: 172 } });
add("ellipse", { width: 270, height: 230, fill: FUR, stroke: outline, transform: { x: 870, y: 300 } });
add("ellipse", { width: 34, height: 50, fill: INK, stroke: null, transform: { x: 920, y: 280 } });
add("ellipse", { width: 12, height: 14, fill: "#ffffff", stroke: null, transform: { x: 926, y: 270 } });
add("ellipse", { width: 26, height: 18, fill: PINK, stroke: { ...outline, width: 4 }, transform: { x: 998, y: 320 } });
for (const dy of [-8, 12]) add("path", { points: [p(0, 0, 0, 0, 40, dy / 2), p(90, dy)], closed: false, stroke: { ...outline, width: 4 }, transform: { x: 990, y: 336 } });

writeDocument(join(FIXTURES, "cat.anima"), editor.doc);
writeFileSync(join(FIXTURES, "cat.png"), await renderPng(editor.doc, { maxSize: REFERENCE_LONG_SIDE }));
