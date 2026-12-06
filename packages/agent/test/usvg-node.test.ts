import { describe, expect, it } from "vitest";
import { createDocument, createEditor, nodeBounds, type Editor } from "@raveanima/core";
import { vectorizeNodeSteps } from "../src/index.js";

// The circle overflows the viewBox, as model output can: the viewBox, not the content, maps onto the image box.
const SVG = '<svg viewBox="0 0 200 100"><rect id="frame" width="200" height="100" fill="#f00"/><circle cx="200" cy="100" r="30"/></svg>';
const SRC = "data:image/png;base64,iVBORw0KGgo=";
const STYLE = { opacity: 0.6, blur: 2, shadow: { color: "#00000080", x: 3, y: 4, blur: 5 } };

interface Setup {
  height?: number;
  group?: { scale: number; rotation: number };
  image?: object;
  edit?: (ed: Editor, image: string, group?: string) => void;
}

function scene({ height = 100, group, image: props = {}, edit }: Setup = {}) {
  const ed = createEditor(createDocument({ name: "t", width: 800, height: 600, background: "#fff", fps: 30 }));
  const add = (type: string, p: object) => ed.execute<{ id: string }>("node.add", { type, props: p }).id;
  const below = add("rect", { name: "below", width: 10, height: 10 });
  const image = add("image", { name: "cat.png", src: SRC, width: 200, height, transform: { x: 300, y: 200, scaleX: 1.2 }, ...STYLE, ...props });
  const above = add("rect", { name: "above", width: 10, height: 10 });
  let g: string | undefined;
  if (group) {
    g = ed.execute<{ id: string }>("node.group", { ids: [below, image, above] }).id;
    ed.execute("node.update", { id: g, props: { transform: { scaleX: group.scale, scaleY: group.scale, rotation: group.rotation } } });
  }
  edit?.(ed, image, g);
  return { ed, image };
}

function animate(ed: Editor, nodeId: string, prop: string) {
  ed.execute("anim.new", { name: "A", duration: 1 });
  ed.execute("keyframe.set", { nodeId, prop, time: 0 });
}

const siblingsOf = (ed: Editor, id: string) => {
  const parent = ed.doc.nodes[id]!.parent;
  return parent ? (ed.doc.nodes[parent] as { children: string[] }).children : ed.doc.root;
};

describe("vectorizeNodeSteps", () => {
  it.each<[string, Setup]>([
    ["a root image", {}],
    ["a stretched root image", { height: 130 }],
    ["an image in a scaled, rotated group", { group: { scale: 1.5, rotation: 30 } }],
    ["an image in an animated group", { group: { scale: 1, rotation: 0 }, edit: (ed, _, g) => animate(ed, g!, "transform.x") }],
  ])("covers %s, directly above it, with its style, as one undo step", (_, setup) => {
    const { ed, image } = scene(setup);
    const box = nodeBounds(ed.doc, image)!;
    const undo = ed.history().undo.length;
    const { target, steps } = vectorizeNodeSteps(ed.doc, image, SVG);
    const [, { id }] = ed.batch(steps) as [unknown, { id: string }];

    const frame = Object.values(ed.doc.nodes).find((n) => n.name === "frame")!;
    const got = nodeBounds(ed.doc, frame.id)!;
    for (const k of ["x", "y", "width", "height"] as const) expect(got[k]).toBeCloseTo(box[k], 3);
    const list = siblingsOf(ed, image);
    expect(list.indexOf(id)).toBe(list.indexOf(image) + 1);
    expect(target.name).toBe("cat");
    expect(ed.doc.nodes[id]).toMatchObject(STYLE);
    expect(ed.doc.nodes[image]).toMatchObject({ name: "cat reference", visible: false });
    expect(ed.history().undo.length).toBe(undo + 1);
    ed.undo();
    expect(ed.doc.nodes[id]).toBeUndefined();
  });

  it("does not stretch a box within half a pixel of the SVG's aspect", () => {
    const { ed, image } = scene({ height: 100.3, image: { transform: { x: 300, y: 200 } } });
    const [, { id }] = ed.batch(vectorizeNodeSteps(ed.doc, image, SVG).steps) as [unknown, { id: string }];
    expect(ed.doc.nodes[id]!.transform.scaleY).toBe(1);
  });

  it.each<[string, Setup, RegExp]>([
    ["a rotated image", { image: { transform: { x: 300, y: 200, rotation: 15 } } }, /rotated or flipped/],
    ["a flipped image", { image: { transform: { x: 300, y: 200, scaleX: -1 } } }, /rotated or flipped/],
    ["a zero-scale image", { image: { transform: { x: 300, y: 200, scaleY: 0 } } }, /zero scale/],
    ["a zero-height image", { image: { height: 0 } }, /give it a size/],
    ["an animated image", { edit: (ed, image) => animate(ed, image, "opacity") }, /track\.delete/],
    ["an image in a locked group", { group: { scale: 1, rotation: 0 }, edit: (ed, _, g) => ed.execute("node.update", { id: g, props: { locked: true } }) }, /is locked/],
    ["a linked image", { image: { src: "https://example.com/cat.png" } }, /base64/],
  ])("refuses %s", (_, setup, error) => {
    const { ed, image } = scene(setup);
    expect(() => vectorizeNodeSteps(ed.doc, image, SVG)).toThrow(error);
  });
});
