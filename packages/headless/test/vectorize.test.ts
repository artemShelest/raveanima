import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { prepareUnlimitedSvg, USVG_DEFAULT_MODEL, USVG_MODELS, type RgbaImage, type VectorClient } from "@raveanima/agent";
import { createDocument, createEditor, type ImageNode } from "@raveanima/core";
import { LocalBackend } from "../src/backend.js";
import { decodeImage, encodePng, vectorizeImage, vectorizeNode } from "../src/vectorize.js";

const CAT = new URL("../../../experiments/stage4/fixtures/cat.png", import.meta.url);

function rgbSha256(img: RgbaImage): string {
  const rgb = new Uint8Array((img.data.length / 4) * 3);
  for (let i = 0, o = 0; i < img.data.length; i += 4, o += 3) rgb.set(img.data.subarray(i, i + 3), o);
  return createHash("sha256").update(rgb).digest("hex");
}

const be16 = (n: number) => [n >> 8, n & 255];
const be32 = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const le24 = (n: number) => [n & 255, (n >> 8) & 255, n >> 16];
const bytes = (...parts: (number[] | string)[]) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));

const png = (w: number, h: number) => bytes("\x89PNG\r\n\x1a\n", be32(13), "IHDR", be32(w), be32(h), [8, 6, 0, 0, 0]);
const jpeg = (w: number, h: number) => bytes([0xff, 0xd8, 0xff, 0xe0], be16(4), [0, 0], [0xff, 0xc0], be16(11), [8], be16(h), be16(w), [1, 1, 0x11, 0]);
const webp = (w: number, h: number) => bytes("RIFF", [0, 0, 0, 0], "WEBPVP8X", [10, 0, 0, 0, 0, 0, 0, 0], le24(w - 1), le24(h - 1));

describe("decodeImage", () => {
  it("decodes the cat to the pixels unlimited_svg.py prepares, through the PNG the model receives", async () => {
    const { image } = prepareUnlimitedSvg(await decodeImage(readFileSync(CAT)));
    expect(rgbSha256(await decodeImage(await encodePng(image)))).toBe("970df86629761103d67458e8d1e2873649a502e58c7334700be5a533b9c2d9e8");
  });

  const LIMITS = /at most 8192 px per side and 32 MP/;
  it.each([
    ["PNG wider than 8192", () => png(8193, 10), LIMITS],
    ["JPEG taller than 8192", () => jpeg(10, 8193), LIMITS],
    ["WebP over 32 MP", () => webp(6000, 6000), LIMITS],
    ["Skia JPEG wider than 8192", () => createCanvas(8193, 1).encode("jpeg"), LIMITS],
    ["Skia WebP wider than 8192", () => createCanvas(8193, 1).encode("webp"), LIMITS],
    ["truncated JPEG", () => jpeg(10, 10).subarray(0, 12), /no readable frame header/],
    ["SVG", () => bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'), /takes a PNG, JPEG or WebP/],
  ])("refuses a %s from its header", async (_, input, error) => {
    await expect(decodeImage(await input())).rejects.toThrow(error);
  });
});

const widePng = () => encodePng({ width: 64, height: 32, data: new Uint8ClampedArray(64 * 32 * 4).fill(200) });
const { digest, promptTokens } = USVG_MODELS[USVG_DEFAULT_MODEL];
const client: VectorClient = {
  version: async () => "0.40.21",
  tags: async () => [{ name: USVG_DEFAULT_MODEL, digest }],
  generate: async () => ({ response: '<svg viewBox="0 0 2048 2048"><rect y="512" width="2048" height="1024" fill="#f00"/></svg>', latencyMs: 1, promptTokens, doneReason: "stop" }),
};

describe("vectorizeImage", () => {
  it("imports the cropped SVG to fit the artboard above a hidden reference, as one undo step", async () => {
    const dir = mkdtempSync(join(tmpdir(), "usvg-"));
    const path = join(dir, "wide.png");
    writeFileSync(path, await widePng());
    const editor = createEditor(createDocument({ width: 1000, height: 1000 }));
    const res = await vectorizeImage(new LocalBackend(editor), client, USVG_DEFAULT_MODEL, path);

    expect(res.box).toEqual({ x: 0, y: 250, width: 1000, height: 500 });
    expect(editor.doc.root).toEqual([res.referenceId, res.id]);
    const ref = editor.doc.nodes[res.referenceId] as ImageNode;
    expect(ref).toMatchObject({ name: "wide reference", visible: false, width: 1000, height: 500, transform: { x: 500, y: 500 } });
    const shown = await loadImage(ref.src);
    expect([shown.width, shown.height]).toEqual([2048, 1024]);
    editor.undo();
    expect(editor.doc.root).toEqual([]);
  });
});

describe("vectorizeNode", () => {
  it("vectorizes an embedded image node in place, as one undo step", async () => {
    const editor = createEditor(createDocument({ width: 1000, height: 1000 }));
    const src = `data:image/png;base64,${Buffer.from(await widePng()).toString("base64")}`;
    const { id: image } = editor.execute<{ id: string }>("node.add", { type: "image", props: { name: "wide.png", src, width: 400, height: 200, transform: { x: 300, y: 300 } } });
    const res = await vectorizeNode(new LocalBackend(editor), client, USVG_DEFAULT_MODEL, image);

    expect(res.box).toEqual({ x: 100, y: 200, width: 400, height: 200 });
    expect(editor.doc.root).toEqual([image, res.id]);
    expect(editor.doc.nodes[image]).toMatchObject({ name: "wide reference", visible: false });
    editor.undo();
    expect(editor.doc.root).toEqual([image]);
  });

  it("imports nothing when the image is replaced while the model runs", async () => {
    const editor = createEditor(createDocument({ width: 1000, height: 1000 }));
    const src = `data:image/png;base64,${Buffer.from(await widePng()).toString("base64")}`;
    const { id: image } = editor.execute<{ id: string }>("node.add", { type: "image", props: { name: "wide.png", src, width: 400, height: 200 } });
    const replacing: VectorClient = {
      ...client,
      generate: async (...args) => {
        editor.execute("node.update", { id: image, props: { src: `${src}AAAA` } });
        return client.generate(...args);
      },
    };
    await expect(vectorizeNode(new LocalBackend(editor), replacing, USVG_DEFAULT_MODEL, image)).rejects.toThrow(/changed while vectorizing/);
    expect(editor.doc.root).toEqual([image]);
  });
});
