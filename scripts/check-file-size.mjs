#!/usr/bin/env node
import { readFileSync } from "node:fs";

const [limitArg, ...files] = process.argv.slice(2);
const limit = Number(limitArg);
if (!Number.isInteger(limit) || limit <= 0) {
  console.error(`check-file-size: first argument must be a positive char limit, got "${limitArg}"`);
  process.exit(2);
}

let failed = false;
for (const file of files) {
  const chars = [...readFileSync(file, "utf8")].length;
  if (chars > limit) {
    console.error(`${file}: ${chars} chars, limit ${limit}. Move details into docs/ and link them.`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
