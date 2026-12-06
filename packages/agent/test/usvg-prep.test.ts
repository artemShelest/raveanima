import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { prepareUnlimitedSvg, type RgbaImage } from "../src/index.js";

// Golden values: `tools.py prep-golden` (experiments/stage4/README.md), Pillow 13.0.0, same pattern formula.
const CAT = fileURLToPath(new URL("../../../experiments/stage4/fixtures/cat.png", import.meta.url));

function pattern(kind: "opaque" | "alpha", width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let i = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data[i] = (x * 37 + y * 11) & 255;
      data[i + 1] = (x * y) & 255;
      data[i + 2] = ((x >> 4) + (y >> 4)) & 1 ? 255 : 0;
      data[i + 3] = kind === "alpha" ? (x * 3 + y * 5) & 255 : 255;
      i += 4;
    }
  }
  return { width, height, data };
}

async function decodeCat(): Promise<RgbaImage> {
  const img = await loadImage(CAT);
  const ctx = createCanvas(img.width, img.height).getContext("2d");
  ctx.drawImage(img, 0, 0);
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(ctx.getImageData(0, 0, img.width, img.height).data) };
}

function rgbSha256(img: RgbaImage): string {
  const rgb = new Uint8Array((img.data.length / 4) * 3);
  for (let i = 0, o = 0; i < img.data.length; i += 4, o += 3) rgb.set(img.data.subarray(i, i + 3), o);
  return createHash("sha256").update(rgb).digest("hex");
}

const sz = (width: number, height: number) => ({ width, height });

describe("prepareUnlimitedSvg matches unlimited_svg.py prepare", () => {
  it.each([
    ["opaque 1024x683 (upscale)", () => pattern("opaque", 1024, 683), "d3c15cda393732c532ee743e1cc0fce03b80d897dc3bd4adde0af1a3c1fd8e8f", sz(2048, 1366), 0, 341, null],
    ["opaque 3000x1700 (downscale)", () => pattern("opaque", 3000, 1700), "5c7072f849fa2714230509f8163d6cc9de36b9768fef209bcbebfe28b8edafac", sz(2048, 1161), 0, 444, null],
    ["opaque 601x1000 (pad 408.5 rounds to even)", () => pattern("opaque", 601, 1000), "b4caaac13446ea219e451ff838aeed9a5d49c5140488e8a48670cc84c4000060", sz(1231, 2048), 408, 0, null],
    ["opaque 2048x2048 (identity)", () => pattern("opaque", 2048, 2048), "f81b323d8735d7b11a7ff592ff337212763d0fb64f94ba04a7a89a44e7170e12", sz(2048, 2048), 0, 0, null],
    ["opaque 900x4000 (vertical pass first)", () => pattern("opaque", 900, 4000), "f67ffb9aeaab2b86ce1dbdc6925372ebd4481677b61ce9d1ae9e86e4bb0f4e77", sz(461, 2048), 794, 0, null],
    ["alpha 700x900 (flattened on white)", () => pattern("alpha", 700, 900), "83ae7fbe38028fcf1fc244d24a9d771d8595e290b9e011d6fac0c7b359cffd62", sz(1593, 2048), 228, 0, "#ffffff"],
    ["fixtures/cat.png", decodeCat, "970df86629761103d67458e8d1e2873649a502e58c7334700be5a533b9c2d9e8", sz(2048, 1366), 0, 341, "#ffffff"],
  ] as const)("%s", async (_, input, sha256, fitted, padX, padY, alphaFlatten) => {
    const source = await input();
    const { image, prep } = prepareUnlimitedSvg(source);
    expect(prep).toEqual({
      source: sz(source.width, source.height), processed: sz(2048, 2048), fitted, padX, padY, alphaFlatten,
    });
    expect(rgbSha256(image)).toBe(sha256);
  });
});
