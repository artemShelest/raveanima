import { describe, expect, it } from "vitest";
import { apply, bandGroupId, bandId, boiled, clone, createDocument, defaultTransform, createEditor, evaluate, evaluateFrame, exportLottie, exportSvg, forEachSegment, INK_LINE, nodeContours, StateMachineRuntime, toned, worldMatrix, type AnimaDocument, type AnimaNode, type Tone } from "../src/index.js";

const FPS = 30;

function scene() {
  const ed = createEditor(createDocument({ width: 400, height: 300, fps: FPS }));
  const box = ed.execute<{ id: string }>("node.add", { type: "rect", props: { fill: "#3080c0" } }).id;
  const cam = ed.execute<{ id: string }>("camera.setup").id;
  ed.execute("anim.new", { duration: 1, loop: "loop" });
  for (const [id, prop, to] of [[box, "transform.x", 300], [cam, "transform.scaleX", 2]] as const) {
    ed.execute("keyframe.set", { nodeId: id, prop, time: 0, value: 0, ease: "linear" });
    ed.execute("keyframe.set", { nodeId: id, prop, time: 1, value: to });
  }
  return { ed, box, cam };
}

describe("drawing cadence", () => {
  it.each([
    [1, 5],
    [2, 4],
    [3, 3],
  ])("on %is frame 5 draws frame %i, in a state-machine blend too, while the camera stays on frame 5; a clip's last frame always draws", (cadence, held) => {
    const { ed, box, cam } = scene();
    ed.execute("style.set", { cadence });
    for (const loop of [0, 1]) {
      const frame = evaluateFrame(ed.doc, loop + 5 / FPS);
      expect(frame.nodes[box]!.transform.x).toBeCloseTo(evaluate(ed.doc, held / FPS).nodes[box]!.transform.x, 9);
      expect(frame.nodes[cam]!.transform.scaleX).toBeCloseTo(evaluate(ed.doc, 5 / FPS).nodes[cam]!.transform.scaleX, 9);
    }
    ed.execute("sm.new", {});
    ed.execute("sm.addInput", { name: "go", type: "bool" });
    ed.execute("sm.addState", { name: "Move", animation: ed.doc.activeAnimation });
    ed.execute("sm.addTransition", { from: "Idle", to: "Move", conditions: [{ input: "go", value: true }], duration: 1 });
    const sm = new StateMachineRuntime(ed.doc);
    sm.setInput("go", true);
    sm.advance(5 / FPS);
    const blend = sm.evaluate();
    expect(blend.nodes[box]!.transform.x).toBeCloseTo(evaluate(ed.doc, held / FPS).nodes[box]!.transform.x * (held / FPS), 9);
    expect(blend.nodes[cam]!.transform.scaleX).toBeCloseTo(1 + (evaluate(ed.doc, 5 / FPS).nodes[cam]!.transform.scaleX - 1) * (5 / FPS), 9);
    ed.execute("anim.update", { duration: 29 / FPS, loop: "none" });
    expect(evaluateFrame(ed.doc, 29 / FPS).nodes[box]!.transform.x).toBeCloseTo(evaluate(ed.doc, 29 / FPS).nodes[box]!.transform.x, 9);
  });
});

describe("state-machine blend cadence", () => {
  it.each([
    [2, 1, 1, 1.5],
    [3, 1, 0.5, 2],
    [2, 3, 1.25, 0.75],
  ])("on %is, from an outgoing clip %i frames in, at speeds %d and %d, the blended drawing holds within each transition hold; the camera moves every frame", (cadence, offset, idle, move) => {
    const { ed, box, cam } = scene();
    ed.execute("style.set", { cadence, boil: 2 });
    ed.execute("sm.new", { idleAnimation: ed.doc.activeAnimation });
    ed.execute("sm.updateState", { state: "Idle", speed: idle });
    ed.execute("sm.addInput", { name: "go", type: "bool" });
    ed.execute("sm.addState", { name: "Move", animation: ed.doc.activeAnimation, speed: move });
    ed.execute("sm.addTransition", { from: "Idle", to: "Move", conditions: [{ input: "go", value: true }], duration: 10 / FPS });
    const sm = new StateMachineRuntime(ed.doc);
    sm.advance(offset / FPS);
    sm.setInput("go", true);
    const frames = Array.from({ length: 10 }, (_, f) => {
      if (f) sm.advance(1 / FPS);
      expect(sm.previous).not.toBeNull();
      const pose = sm.evaluate();
      return { x: pose.nodes[box]!.transform.x, cam: pose.nodes[cam]!.transform.scaleX, boil: nodeContours(boiled(pose).nodes[box]!)[0]!.points };
    });
    frames.forEach(({ x, cam, boil }, f) => {
      const start = frames[f - (f % cadence)]!;
      const moved = (b: typeof boil) => (b.length === boil.length ? Math.max(...boil.map((p, i) => Math.hypot(p.x - b[i]!.x, p.y - b[i]!.y))) : Infinity);
      if (f % cadence) expect([x, moved(start.boil)]).toEqual([expect.closeTo(start.x, 9), expect.closeTo(0, 9)]);
      else if (f) expect([Math.abs(x - frames[f - 1]!.x), moved(frames[f - 1]!.boil)]).toEqual([expect.toSatisfy((d: number) => d > 1e-6), expect.toSatisfy((d: number) => d > 0.1)]);
      if (f) expect(cam).not.toBeCloseTo(frames[f - 1]!.cam, 6);
    });
  });
});

it.each([
  [0, false],
  [2, true],
])("with boil %d, a state playing a looping animation without tracks keeps moving: %s", (boil, moving) => {
  const ed = createEditor(createDocument({ width: 400, height: 300, fps: FPS }));
  ed.execute("node.add", { type: "rect" });
  ed.execute("anim.new", { duration: 1, loop: "loop" });
  ed.execute("style.set", { boil });
  ed.execute("sm.new", { idleAnimation: ed.doc.activeAnimation });
  const sm = new StateMachineRuntime(ed.doc);
  expect(sm.advance(1 / FPS)).toBe(moving);
});

describe("style.set", () => {
  it("changes only doc.style, which renders and exports never write back, merges fields, validates and undoes", () => {
    const { ed } = scene();
    ed.execute("node.add", { type: "path", props: { points: [{ x: 0, y: 0, outX: 30, outY: -20 }, { x: 90, y: 0 }, { x: 40, y: 50 }], closed: true, stroke: { paint: "#e8a24a", width: 12 } } });
    const before = clone(ed.doc);
    const style = { cadence: 2, tone: "ink", boil: 2, seed: 7 };
    expect(ed.execute("style.set", style)).toEqual(style);
    exportSvg(ed.doc, 0.5);
    toned(boiled(ed.doc));
    const warnings: string[] = [];
    exportLottie(ed.doc, null, warnings);
    expect(warnings).toContain("line boil is not exported to Lottie: shapes keep their authored outlines");
    expect({ ...ed.doc, style: undefined }).toEqual(before);
    expect(ed.execute("style.set", { tone: "mono", boil: 0 })).toEqual({ ...style, tone: "mono", boil: 0 });
    expect(ed.doc.style).toEqual({ cadence: 2, tone: "mono", seed: 7 });
    for (const [params, error] of [
      [{ cadence: 4 }, /cadence: cadence must be 1 \(smooth\), 2 \(on twos\) or 3/],
      [{ tone: "sepia" }, /tone:/],
      [{ boil: -1 }, /boil: boil must be from 0 \(off\) to 50 drawing units/],
      [{ boil: 50.5 }, /boil: boil must be from 0/],
      [{ seed: 1.5 }, /seed: seed must be a whole number from 0 to 2147483647/],
      [{ seed: -1 }, /seed: seed must be a whole number/],
    ] as const)
      expect(() => ed.execute("style.set", params)).toThrow(error);
    ed.execute("history.undo");
    expect(ed.doc.style).toEqual(style);
    ed.execute("history.undo");
    expect(ed.doc).toEqual(before);
    ed.execute("style.set", { cadence: 3 });
    ed.execute("style.set", { cadence: 1, tone: "color" });
    expect("style" in ed.doc).toBe(false);
  });
});

describe("tones", () => {
  const black = { paint: { type: "solid", color: "#000000" } };
  const white = { paint: { type: "solid", color: "#ffffff" } };
  it.each<[Tone, Record<string, unknown>, Partial<AnimaNode>, [Partial<AnimaNode>, number]?]>([
    ["mono", { fill: "#3080c0", stroke: { paint: "#e8a24a", width: 5 }, shadow: { color: "#e8a24a80" } }, { fill: { type: "solid", color: "#747474" }, stroke: { paint: { type: "solid", color: "#ababab" }, width: 5 } as never, shadow: { color: "#ababab80" } as never }],
    ["mono", { fill: { type: "linear", from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stops: [{ offset: 0, color: "#33261a80" }] } }, { fill: { type: "linear", from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stops: [{ offset: 0, color: "#28282880" }] } }],
    ["ink", { fill: "#3080c080", shadow: { color: "#000000" } }, { fill: { type: "solid", color: "#ffffff80" }, stroke: { ...black, width: INK_LINE } as never, shadow: null }],
    ["ink", { fill: "#3080c0", stroke: { paint: "#e8a24a", width: 6 } }, { fill: { type: "solid", color: "#ffffff" }, stroke: { ...black, width: 6 } as never }],
    ["ink", { type: "path", closed: false, fill: "#3080c0", stroke: null }, { stroke: null }],
    ["ink", { type: "path", closed: false, stroke: { paint: "#e8a24a", width: 4 } }, { fill: { type: "none" }, stroke: { ...black, width: 4 } as never }],
    ["ink", { type: "text", fill: "#e8a24a" }, { fill: { type: "solid", color: "#000000" }, stroke: null }],
    ["ink", { type: "ellipse", fill: "#33261a" }, { fill: { type: "solid", color: "#000000" }, stroke: null }],
    ["ink", { fill: { type: "linear", from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stops: [{ offset: 0, color: "#000000" }, { offset: 1, color: "#606060" }] } }, { fill: { type: "linear", from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, stops: [{ offset: 0, color: "#000000" }, { offset: 1, color: "#000000" }] }, stroke: null }],
    ["ink", { type: "path", closed: false, opacity: 0.5, blur: 5, transform: { x: 40, scaleX: 4, originY: 7 }, stroke: { paint: "#e8a24a80", width: 26 } }, { opacity: 1, blur: 0, transform: defaultTransform(), stroke: { ...white, width: 26 } as never }, [{ opacity: 1, blur: 0, transform: defaultTransform(), fill: { type: "none" }, stroke: { ...black, width: 26 + 2 * INK_LINE } as never }, (0.5 * 0x80) / 255]],
    ["ink", { type: "path", closed: false, stroke: { paint: "#33261a", width: 12 } }, { stroke: { ...black, width: 12 } as never }],
  ])("%s draws %j as %j, band %j", (tone, { type = "rect", ...props }, expected, band) => {
    const ed = createEditor(createDocument({ background: "#3080c0" }));
    const id = ed.execute<{ id: string }>("node.add", { type, props }).id;
    ed.execute("style.set", { tone });
    const out = toned(ed.doc);
    expect(out.nodes[id]).toMatchObject(expected);
    expect(out.root).toEqual(band ? [bandGroupId(id)] : [id]);
    if (band) {
      expect(out.nodes[bandGroupId(id)]).toMatchObject({ opacity: band[1], blur: props.blur, transform: ed.doc.nodes[id]!.transform, children: [bandId(id), id] });
      expect(out.nodes[bandId(id)]).toMatchObject(band[0]);
    }
    expect(out.background).toBe(tone === "mono" ? "#747474" : "#ffffff");
  });
});

describe("ink Lottie export", () => {
  type Tr = { p: { a: number; k: unknown }; r: { k: unknown }; s: { k: unknown }; o: { a: number; k: unknown } };
  type Gr = { ty: string; nm: string; it: (Gr & Tr)[] };
  it("puts the node's transform, opacity and blur on its band group only, keyed tracks included", () => {
    const ed = createEditor(createDocument({ fps: FPS }));
    const id = ed.execute<{ id: string }>("node.add", { type: "path", props: { closed: false, points: [{ x: 0, y: 0 }, { x: 60, y: 0 }], opacity: 0.5, blur: 3, stroke: { paint: "#e8a24a", width: 20 }, transform: { x: 40, y: 30, rotation: 20, scaleX: 2 } } }).id;
    ed.execute("anim.new", { duration: 1 });
    for (const [prop, a, b] of [["transform.x", 40, 90], ["opacity", 0.5, 1]] as const) {
      ed.execute("keyframe.set", { nodeId: id, prop, time: 0, value: a });
      ed.execute("keyframe.set", { nodeId: id, prop, time: 1, value: b });
    }
    ed.execute("style.set", { tone: "ink" });
    const warnings: string[] = [];
    const layer = (exportLottie(ed.doc, null, warnings) as { layers: { ef?: { nm: string; ef: { v: { k: number } }[] }[]; shapes: Gr[] }[] }).layers[0]!;
    expect(layer.ef?.map((e) => [e.nm, e.ef[0]!.v.k])).toEqual([["Gaussian Blur", 6]]);
    const group = layer.shapes[0]!;
    const tr = (g: Gr) => g.it.find((i) => i.ty === "tr")!;
    expect(tr(group)).toMatchObject({ p: { a: 1 }, r: { k: 20 }, s: { k: [200, 100] }, o: { a: 1 } });
    const kids = group.it.filter((i) => i.ty === "gr");
    expect(kids).toHaveLength(2);
    for (const kid of kids) expect(tr(kid)).toMatchObject({ p: { a: 0, k: [0, 0] }, r: { k: 0 }, s: { k: [100, 100] }, o: { a: 0, k: 100 } });
    expect(warnings.filter((w) => /blur/.test(w))).toEqual([]);
  });

  it.each<[string, Record<string, unknown>, [string, unknown, unknown, string?][], boolean]>([
    ["a light colour and a thick width, each harmless alone, together band a dark thin stroke", { stroke: { paint: "#33261a", width: 4 } }, [["stroke.paint.color", "#33261a", "#e8a24a"], ["stroke.width", 4, 12]], true],
    ["a width easing past its last key bands a light stroke", { stroke: { paint: "#e8a24a", width: 4 } }, [["stroke.width", 4, 8, "backOut"]], true],
    ["a light fill turning dark", { fill: "#e8a24a" }, [["fill.color", "#e8a24a", "#33261a"]], true],
    ["a dark stroke that thickens and stays dark", { stroke: { paint: "#33261a", width: 4 } }, [["stroke.paint.color", "#33261a", "#000000"], ["stroke.width", 4, 12]], false],
  ])("warns that ink may change from the rest-pose choice iff %s", (_, props, tracks, warns) => {
    const ed = createEditor(createDocument({ fps: FPS }));
    const id = ed.execute<{ id: string }>("node.add", { type: "rect", props: { fill: "#ffffff", ...props } }).id;
    ed.execute("anim.new", { duration: 1 });
    for (const [prop, a, b, ease = "linear"] of tracks) {
      ed.execute("keyframe.set", { nodeId: id, prop, time: 0, value: a, ease });
      ed.execute("keyframe.set", { nodeId: id, prop, time: 1, value: b });
    }
    ed.execute("style.set", { tone: "ink" });
    const warnings: string[] = [];
    exportLottie(ed.doc, null, warnings);
    expect(warnings.some((w) => w.includes("can change what ink draws"))).toBe(warns);
  });
});
describe("line boil", () => {
  const paths = (svg: string) => [...svg.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
  const frame = (doc: AnimaDocument, f: number, seed = 1) => paths(exportSvg({ ...doc, style: { ...doc.style, seed } }, f / FPS));

  // On ones the moving box changes pose between frames, so only the still path is compared there.
  it.each([
    ["the same seed and time", true, 2, [4, 1], [4, 1]],
    ["a held frame on twos, the camera moving", true, 2, [4, 1], [5, 1]],
    ["the same drawing a loop later", true, 2, [4, 1], [FPS + 4, 1]],
    ["the next drawing", false, 2, [4, 1], [6, 1]],
    ["another seed", false, 2, [4, 1], [4, 2]],
    ["a fifth of a frame later on ones, as playback and scrubbing sample", true, 1, [4, 1], [4.2, 1]],
    ["the next frame on ones", false, 1, [4, 1], [5, 1]],
  ] as const)("%s: the outlines are the same is %s", (_, same, cadence, [fa, sa], [fb, sb]) => {
    const { ed } = scene();
    ed.execute("node.add", { type: "path", props: { closed: false, points: [{ x: 20, y: 200 }, { x: 180, y: 260, inX: -40, inY: 0 }], stroke: { paint: "#000000", width: 3 } } });
    ed.execute("style.set", { cadence, boil: 2 });
    const compared = (d: string[]) => (cadence === 1 ? d.slice(1) : d);
    const a = frame(ed.doc, fa, sa);
    expect(a).not.toEqual(paths(exportSvg({ ...ed.doc, style: { cadence } }, fa / FPS)));
    expect(a.length).toBe(2);
    if (same) expect(compared(frame(ed.doc, fb, sb))).toEqual(compared(a));
    else expect(compared(frame(ed.doc, fb, sb)).every((d, i) => d !== compared(a)[i])).toBe(true);
  });

  const world = (doc: AnimaDocument, id: string, n: number) => {
    const m = worldMatrix(doc, id);
    const out: { x: number; y: number }[] = [];
    for (const c of nodeContours(doc.nodes[id]!))
      forEachSegment(c.points, c.closed, (a, c1x, c1y, c2x, c2y, b) => {
        for (let i = 0; i <= n; i++) {
          const t = i / n, u = 1 - t;
          out.push(apply(m, u * u * u * a.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * b.x, u * u * u * a.y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * b.y));
        }
      });
    return out;
  };
  const gap = (a: { x: number; y: number }[], b: { x: number; y: number }[]) => (a.length === b.length ? Math.max(...a.map((p, i) => Math.hypot(p.x - b[i]!.x, p.y - b[i]!.y))) : Infinity);

  it.each<[string, string, Record<string, unknown>, number]>([
    ["a rounded rect, stretched", "rect", { width: 90, height: 60, cornerRadius: 12, transform: { x: 200, y: 150, scaleX: 3, rotation: 30 } }, 1],
    ["a curved path with a hole", "path", { points: [{ x: 0, y: 0, outX: 60, outY: -40 }, { x: 160, y: 0 }, { x: 80, y: 120 }], closed: true, subpaths: [{ closed: true, points: [{ x: 60, y: 20 }, { x: 100, y: 20 }, { x: 80, y: 50 }] }], transform: { x: 120, y: 90 } }, 1],
    ["a star under a camera zoomed 2x", "star", { radius: 40, innerRadius: 18, transform: { x: 200, y: 150 } }, 2],
  ])("%s moves by at most boil, times the camera zoom, in world units, and by a good part of it", (_, type, props, zoom) => {
    const BOIL = 3;
    const ed = createEditor(createDocument({ width: 400, height: 300 }));
    const id = ed.execute<{ id: string }>("node.add", { type, props }).id;
    if (zoom !== 1) ed.execute("node.update", { id: ed.execute<{ id: string }>("camera.setup").id, props: { transform: { scaleX: zoom, scaleY: zoom } } });
    ed.execute("style.set", { boil: BOIL, seed: 3 });
    const source = world(ed.doc, id, 800);
    const moved = world(boiled(ed.doc), id, 4).map((p) => Math.min(...source.map((q) => Math.hypot(p.x - q.x, p.y - q.y))));
    expect(Math.max(...moved)).toBeLessThanOrEqual(BOIL * zoom + 0.05);
    expect(Math.max(...moved)).toBeGreaterThan(0.5 * BOIL * zoom);
  });

  it("boils in drawing units: a part scaled down boils as the outline drawn at that size, and the camera's zoom and pan leave the drawing's boil as it is", () => {
    const make = (ellipse: Record<string, unknown>) => {
      const ed = createEditor(createDocument({ width: 400, height: 300 }));
      const id = ed.execute<{ id: string }>("node.add", { type: "ellipse", props: ellipse }).id;
      ed.execute("node.update", { id: ed.execute<{ id: string }>("node.group", { ids: [id] }).id, props: { transform: { rotation: 40 } } });
      ed.execute("style.set", { boil: 3, seed: 3 });
      return { ed, id };
    };
    const small = make({ width: 120, height: 80, transform: { x: 100, y: 80, scaleX: 0.25, scaleY: 0.25 } });
    const drawn = make({ width: 30, height: 20, transform: { x: 100, y: 80 } });
    expect(gap(world(boiled(small.ed.doc), small.id, 4), world(boiled(drawn.ed.doc), drawn.id, 4))).toBeLessThan(1e-6);
    expect(gap(world(boiled(drawn.ed.doc), drawn.id, 4), world(drawn.ed.doc, drawn.id, 4))).toBeGreaterThan(1);
    const still = boiled(drawn.ed.doc).nodes[drawn.id]!;
    drawn.ed.execute("node.update", { id: drawn.ed.execute<{ id: string }>("camera.setup").id, props: { transform: { x: 260, scaleX: 2, scaleY: 2 } } });
    expect(gap(nodeContours(boiled(drawn.ed.doc).nodes[drawn.id]!)[0]!.points, nodeContours(still)[0]!.points)).toBeLessThan(1e-9);
  });

  const separation = (a: { x: number; y: number }[], b: { x: number; y: number }[]) => {
    const toPolyline = (p: { x: number; y: number }, line: { x: number; y: number }[]) =>
      Math.min(...line.slice(1).map((q, i) => {
        const o = line[i]!, dx = q.x - o.x, dy = q.y - o.y, l = dx * dx + dy * dy;
        const t = l ? Math.max(0, Math.min(1, ((p.x - o.x) * dx + (p.y - o.y) * dy) / l)) : 0;
        return Math.hypot(p.x - o.x - t * dx, p.y - o.y - t * dy);
      }));
    return Math.max(...a.map((p) => toPolyline(p, b)), ...b.map((p) => toPolyline(p, a)));
  };

  // Each row draws the same edge twice with different anchors; window [x0, y0, x1, y1] keeps the shared stretch. The
  // curve's bound is the sag of the 16-point polylines the check compares, not a gap in the boil.
  it.each<[string, Record<string, unknown>, Record<string, unknown>, number[], number]>([
    ["a straight line, with and without an anchor at its middle", { type: "path", props: { closed: false, points: [{ x: 40, y: 100 }, { x: 340, y: 100 }] } }, { type: "path", props: { closed: false, points: [{ x: 40, y: 100 }, { x: 190, y: 100 }, { x: 340, y: 100 }] } }, [-Infinity, -Infinity, Infinity, Infinity], 1e-6],
    ["a rect's top edge, and a path abutting it with two more anchors on that edge", { type: "rect", props: { width: 200, height: 100, transform: { x: 200, y: 150 } } }, { type: "path", props: { closed: true, points: [{ x: 100, y: 100 }, { x: 160, y: 100 }, { x: 237, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 20 }, { x: 100, y: 20 }] } }, [120, 80, 280, 120], 1e-6],
    ["a curve, whole and split by de Casteljau at t = 0.3", { type: "path", props: { closed: false, points: [{ x: 60, y: 200, outX: 60, outY: -120 }, { x: 340, y: 200, inX: -60, inY: -120 }] } }, { type: "path", props: { closed: false, points: [{ x: 60, y: 200, outX: 18, outY: -36 }, { x: 135.6, y: 124.4, inX: -30.6, inY: 14.4, outX: 71.4, outY: -33.6 }, { x: 340, y: 200, inX: -42, inY: -84 }] } }, [-Infinity, -Infinity, Infinity, Infinity], 1e-3],
  ])("%s boil to the same outline", (_, a, b, [x0, y0, x1, y1], bound) => {
    const ed = createEditor(createDocument({ width: 400, height: 300 }));
    const [ia, ib] = [a, b].map((n) => ed.execute<{ id: string }>("node.add", n).id);
    ed.execute("style.set", { boil: 10, seed: 3 });
    const inside = (p: { x: number; y: number }) => p.x >= x0! && p.x <= x1! && p.y >= y0! && p.y <= y1!;
    const [sa, sb] = [ia!, ib!].map((id) => world(boiled(ed.doc), id, 16).filter(inside));
    expect(sa!.length).toBeGreaterThan(30);
    expect(separation(sa!, sb!)).toBeLessThan(bound);
  });

  it("an ink band and its white stroke, a fill and its outline, a separate outline node on that fill, and a hidden clip mask and its shape share one wobbled contour", () => {
    const ed = createEditor(createDocument({ width: 400, height: 300 }));
    ed.execute("node.add", { type: "path", props: { closed: false, points: [{ x: 40, y: 40 }, { x: 300, y: 120 }], stroke: { paint: "#e8a24a", width: 20 }, opacity: 0.5 } });
    ed.execute("node.add", { type: "ellipse", props: { width: 120, height: 80, fill: "#e8a24a", transform: { x: 200, y: 200 } } });
    ed.execute("node.add", { type: "ellipse", props: { width: 120, height: 80, fill: { type: "none" }, stroke: { paint: "#000000", width: 2 }, transform: { x: 200, y: 200 } } });
    ed.execute("style.set", { tone: "ink", boil: 2 });
    const [band, line, ellipse, outline] = paths(exportSvg(ed.doc));
    expect(band).toBe(line);
    expect(outline).toBe(ellipse);
    expect(band).not.toBe(paths(exportSvg({ ...ed.doc, style: { tone: "ink" } }))[0]);
    expect(exportSvg(ed.doc)).toMatch(new RegExp(`d="${ellipse}" fill="rgb\\(255,255,255\\)" stroke="rgb\\(0,0,0\\)"`));
    const mask = ed.execute<{ id: string }>("node.add", { type: "ellipse", props: { width: 120, height: 80, visible: false, transform: { x: 200, y: 200 } } }).id;
    const clip = ed.execute<{ id: string }>("node.group", { ids: [mask, ed.execute<{ id: string }>("node.add", { type: "rect", props: { width: 300, height: 30, transform: { x: 200, y: 200 } } }).id] }).id;
    ed.execute("node.update", { id: clip, props: { clip: true } });
    expect(exportSvg(ed.doc).match(/<clipPath[^>]*><path[^>]* d="([^"]+)"/)?.[1]).toBe(ellipse);
  });
});
