import { describe, expect, it } from "vitest";
import { clone, createDocument, createEditor, evaluate, worldMatrix, type Editor } from "../src/index.js";

const W = 800;
const H = 600;

function scene(): { ed: Editor; leaves: string[] } {
  const ed = createEditor(createDocument({ width: W, height: H }));
  const add = (type: string, props: object, parent?: string) => ed.execute<{ id: string }>("node.add", { type, props, parent }).id;
  const rect = add("rect", { transform: { x: 100, y: 120, rotation: 30, scaleX: 1.5, originX: 10, originY: -20 } });
  const group = add("group", { transform: { x: 400, y: 300, rotation: -15 } });
  const dot = add("ellipse", { transform: { x: 30, y: 40 } }, group);
  ed.execute("anim.new", { duration: 2, loop: "none" });
  ed.execute("keyframe.set", { nodeId: rect, prop: "transform.rotation", time: 0, value: 30 });
  ed.execute("keyframe.set", { nodeId: rect, prop: "transform.rotation", time: 2, value: 90 });
  return { ed, leaves: [rect, dot] };
}

const placementsAt = (ed: Editor, t: number, ids: string[]) => ids.map((id) => worldMatrix(evaluate(ed.doc, t), id));
const placements = (ed: Editor, ids: string[]) => [0, 1].flatMap((t) => placementsAt(ed, t, ids));

function expectSamePlacements(after: number[][], before: number[][]): void {
  after.forEach((m, i) => m.forEach((v, j) => expect(v).toBeCloseTo(before[i]![j]!, 5)));
}

describe("camera.setup", () => {
  it("wraps every top-level node in one group pivoting at the artboard centre, moves nothing, and repeats as a no-op", () => {
    const { ed, leaves } = scene();
    const root = [...ed.doc.root];
    const before = placements(ed, leaves);
    const { id, moved } = ed.execute<{ id: string; moved: string[] }>("camera.setup");
    expect(moved).toEqual(root);
    expect(ed.doc.root).toEqual([id]);
    expect(ed.doc.nodes[id]).toMatchObject({ name: "Camera", children: root, transform: { x: W / 2, y: H / 2, originX: W / 2, originY: H / 2 } });
    expectSamePlacements(placements(ed, leaves), before);
    const settled = clone(ed.doc);
    expect(ed.execute("camera.setup")).toEqual({ id, moved: [] });
    expect(ed.doc).toEqual(settled);
    ed.execute("node.update", { id, props: { transform: { scaleX: 0, scaleY: 0 } } });
    expect(ed.execute("camera.setup")).toEqual({ id, moved: [] });
  });

  it("recognises a renamed, zoomed, panning camera and moves later top-level nodes in, keeping place at the playhead, stacking, pivot and tracks", () => {
    const { ed, leaves } = scene();
    const cam = ed.execute<{ id: string }>("camera.setup").id;
    ed.execute("node.update", { id: cam, props: { name: "Shot", transform: { scaleX: 6, scaleY: 6 } } });
    ed.execute("node.setPivot", { id: cam, originX: 100, originY: 150 });
    ed.execute("keyframe.set", { nodeId: cam, prop: "transform.x", time: 0, value: 250 });
    ed.execute("keyframe.set", { nodeId: cam, prop: "transform.x", time: 1, value: 300 });
    ed.execute("time.set", { time: 0.5 });
    const below = ed.execute<{ id: string }>("node.add", { type: "star", props: { transform: { x: 50, y: 60 } }, index: 0 }).id;
    const above = ed.execute<{ id: string }>("node.add", { type: "rect", props: { transform: { x: 700, y: 500, rotation: 45 } } }).id;
    const inside = [...(ed.doc.nodes[cam] as { children: string[] }).children];
    const camera = clone({ node: ed.doc.nodes[cam]!.transform, tracks: ed.doc.animations[0]!.tracks.filter((t) => t.nodeId === cam) });
    const before = placementsAt(ed, 0.5, [...leaves, below, above]);
    expect(ed.execute("camera.setup")).toEqual({ id: cam, moved: [below, above] });
    expect(ed.doc.root).toEqual([cam]);
    expect((ed.doc.nodes[cam] as { children: string[] }).children).toEqual([below, ...inside, above]);
    expect({ node: ed.doc.nodes[cam]!.transform, tracks: ed.doc.animations[0]!.tracks.filter((t) => t.nodeId === cam) }).toEqual(camera);
    expectSamePlacements(placementsAt(ed, 0.5, [...leaves, below, above]), before);
  });

  it.each([
    ["a node with transform tracks under a zoomed camera", { scaleX: 2, scaleY: 2 }, {}, true],
    ["a rotated node under unequal camera scales (would need a shear)", { scaleX: 2, scaleY: 1 }, { rotation: 45 }, false],
  ])("refuses, changing nothing, to sweep in %s", (_, camScale, birdTransform, keyed) => {
    const { ed } = scene();
    const cam = ed.execute<{ id: string }>("camera.setup").id;
    ed.execute("node.update", { id: cam, props: { transform: camScale } });
    const b = ed.execute<{ id: string }>("node.add", { type: "rect", props: { name: "Bird", transform: { x: 300, ...birdTransform } } }).id;
    if (keyed) for (const [time, value] of [[0, 300], [2, 500]]) ed.execute("keyframe.set", { nodeId: b, prop: "transform.x", time, value });
    const before = clone(ed.doc);
    expect(() => ed.execute("camera.setup")).toThrow(/Bird.*parent: /);
    expect(ed.doc).toEqual(before);
  });
});
