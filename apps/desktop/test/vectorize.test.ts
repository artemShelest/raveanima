import { describe, expect, it } from "vitest";
import { createDocument, createEditor, nodeBounds, type Editor } from "@raveanima/core";
import { applyVector } from "../src/vectorize";

// The circle overflows the viewBox, as model output can: the viewBox, not the content, maps onto the image box.
const SVG = '<svg viewBox="0 0 200 100"><rect id="frame" width="200" height="100" fill="#f00"/><circle cx="200" cy="100" r="30"/></svg>';
const VIEW_BOX: [number, number, number, number] = [0, 0, 200, 100];

function scene(height: number, group?: { scale: number; rotation?: number }) {
  const ed = createEditor(createDocument({ name: "t", width: 800, height: 600, background: "#fff", fps: 30 }));
  const add = (type: string, props: object) => ed.execute<{ id: string }>("node.add", { type, props }).id;
  const below = add("rect", { name: "below", width: 10, height: 10 });
  const image = add("image", { name: "cat.png", src: "data:image/png;base64,", width: 200, height, transform: { x: 300, y: 200 } });
  const above = add("rect", { name: "above", width: 10, height: 10 });
  if (group) {
    const g = ed.execute<{ id: string }>("node.group", { ids: [below, image, above] }).id;
    ed.execute("node.update", { id: g, props: { transform: { scaleX: group.scale, scaleY: group.scale, rotation: group.rotation ?? 0 } } });
  }
  return { ed, image };
}

const siblingsOf = (ed: Editor, id: string) => {
  const parent = ed.doc.nodes[id]!.parent;
  return parent ? (ed.doc.nodes[parent] as { children: string[] }).children : ed.doc.root;
};

describe("applyVector", () => {
  it.each([
    ["a root image", 100, undefined],
    ["a stretched root image", 130, undefined],
    ["an image in a scaled group", 100, { scale: 1.5 }],
  ])("covers %s, directly above it, as one undo step", (_, height, group) => {
    const { ed, image } = scene(height, group);
    const box = nodeBounds(ed.doc, image)!;
    const undo = ed.history().undo.length;
    const { id, name } = applyVector(ed, image, SVG, VIEW_BOX);

    const frame = Object.values(ed.doc.nodes).find((n) => n.name === "frame")!;
    const got = nodeBounds(ed.doc, frame.id)!;
    for (const k of ["x", "y", "width", "height"] as const) expect(got[k]).toBeCloseTo(box[k], 3);
    const list = siblingsOf(ed, image);
    expect(list.indexOf(id)).toBe(list.indexOf(image) + 1);
    expect(name).toBe("cat");
    expect(ed.doc.nodes[image]).toMatchObject({ name: "cat reference", visible: false });
    expect(ed.history().undo.length).toBe(undo + 1);
    ed.undo();
    expect(ed.doc.nodes[id]).toBeUndefined();
  });

  it("refuses an image in a rotated group and leaves the scene unchanged", () => {
    const { ed, image } = scene(100, { scale: 1, rotation: 30 });
    const before = JSON.stringify(ed.doc);
    expect(() => applyVector(ed, image, SVG, VIEW_BOX)).toThrow(/rotated, skewed or flipped/);
    expect(JSON.stringify(ed.doc)).toBe(before);
  });
});
