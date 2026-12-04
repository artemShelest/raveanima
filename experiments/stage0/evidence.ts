import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { exportSvg, type AnimaDocument } from "../../packages/core/src/index.js";
import { readDocument, writeDocument } from "../../packages/headless/src/io.js";
import { renderContactSheet, renderPng } from "../../packages/headless/src/render.js";
import { changedPaths } from "./diff.js";

const PREVIEW_MAX_SIZE = 512;
const FINAL_TIME = 0;

export async function previewBase64(doc: AnimaDocument, time: number): Promise<string> {
  return (await renderPng(doc, { time, maxSize: PREVIEW_MAX_SIZE })).toString("base64");
}

export async function writeStepEvidence(out: string, stepId: string, doc: AnimaDocument): Promise<string[]> {
  const files = [`${stepId}.anima`, `${stepId}.png`];
  writeDocument(join(out, files[0]!), doc);
  writeFileSync(join(out, files[1]!), await renderPng(doc, { time: 0 }));
  if (doc.animations.length > 0) {
    files.push(`${stepId}-sheet.png`);
    writeFileSync(join(out, files[2]!), await renderContactSheet(doc, { mode: "keys" }));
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
  const files = ["final.anima", "final.svg", "final.png"];
  writeDocument(join(out, "final.anima"), doc);
  const reopened = readDocument(join(out, "final.anima"));
  const reopenedEqual = isDeepStrictEqual(reopened, doc);
  writeFileSync(join(out, "final.svg"), exportSvg(doc, FINAL_TIME));
  writeFileSync(join(out, "final.png"), await renderPng(doc, { time: FINAL_TIME }));
  return { files, time: FINAL_TIME, reopenedEqual, reopenedDiff: reopenedEqual ? [] : changedPaths(doc, reopened) };
}
