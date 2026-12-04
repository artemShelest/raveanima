import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { exportSvg, type AnimaDocument, type ImageNode } from "../../packages/core/src/index.js";
import { readDocument, writeDocument } from "../../packages/headless/src/io.js";
import { renderContactSheet, renderPng } from "../../packages/headless/src/render.js";
import { changedPaths } from "./diff.js";

const PREVIEW_MAX_SIZE = 512;
const FINAL_TIME = 0;

function assertRenderSafe(doc: AnimaDocument): AnimaDocument {
  const unsafe = Object.values(doc.nodes).find((n): n is ImageNode => n.type === "image" && !n.src.startsWith("data:"));
  if (unsafe) throw new Error(`Refusing to render: image node ${unsafe.id} loads "${unsafe.src}" from outside the document`);
  return doc;
}

export async function previewBase64(doc: AnimaDocument, time: number): Promise<string> {
  return (await renderPng(assertRenderSafe(doc), { time, maxSize: PREVIEW_MAX_SIZE })).toString("base64");
}

export async function writeStepEvidence(out: string, stepId: string, doc: AnimaDocument): Promise<string[]> {
  assertRenderSafe(doc);
  const files = [`${stepId}.anima`, `${stepId}.png`];
  writeDocument(join(out, files[0]!), doc);
  writeFileSync(join(out, files[1]!), await renderPng(doc, { time: 0 }));
  if (doc.animations.length > 0) {
    const sheets = { [`${stepId}-sheet.png`]: "keys", [`${stepId}-even.png`]: "even" } as const;
    for (const [file, mode] of Object.entries(sheets)) {
      writeFileSync(join(out, file), await renderContactSheet(doc, { mode }));
      files.push(file);
    }
  }
  return files;
}

export interface FinalEvidence {
  files: string[];
  time: number;
  reopenedEqual: boolean;
  reopenedDiff: string[];
}

export async function writeFinalEvidence(out: string, doc: AnimaDocument): Promise<FinalEvidence> {
  assertRenderSafe(doc);
  const files = ["final.anima", "final.svg", "final.png"];
  writeDocument(join(out, "final.anima"), doc);
  const reopened = readDocument(join(out, "final.anima"));
  const reopenedEqual = isDeepStrictEqual(reopened, doc);
  writeFileSync(join(out, "final.svg"), exportSvg(doc, FINAL_TIME));
  writeFileSync(join(out, "final.png"), await renderPng(doc, { time: FINAL_TIME }));
  return { files, time: FINAL_TIME, reopenedEqual, reopenedDiff: reopenedEqual ? [] : changedPaths(doc, reopened) };
}
