import { describe, expect, it } from "vitest";
import { bandGroupId, bandId, clone, createDocument, defaultTransform, createEditor, evaluate, evaluateFrame, exportLottie, exportSvg, INK_LINE, StateMachineRuntime, toned, type AnimaNode, type Tone } from "../src/index.js";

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
    ed.execute("style.set", { cadence });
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
      return { x: pose.nodes[box]!.transform.x, cam: pose.nodes[cam]!.transform.scaleX };
    });
    frames.forEach(({ x, cam }, f) => {
      const start = frames[f - (f % cadence)]!;
      if (f % cadence) expect(x).toBeCloseTo(start.x, 9);
      else if (f) expect(x).not.toBeCloseTo(frames[f - 1]!.x, 6);
      if (f) expect(cam).not.toBeCloseTo(frames[f - 1]!.cam, 6);
    });
  });
});

describe("style.set", () => {
  it("changes only doc.style, which renders and exports never write back, merges fields, validates and undoes", () => {
    const { ed } = scene();
    const before = clone(ed.doc);
    expect(ed.execute("style.set", { cadence: 2, tone: "ink" })).toEqual({ cadence: 2, tone: "ink" });
    exportSvg(ed.doc, 0.5);
    exportLottie(ed.doc);
    expect({ ...ed.doc, style: undefined }).toEqual(before);
    expect(ed.execute("style.set", { tone: "mono" })).toEqual({ cadence: 2, tone: "mono" });
    expect(() => ed.execute("style.set", { cadence: 4 })).toThrow(/cadence: cadence must be 1 \(smooth\), 2 \(on twos\) or 3/);
    expect(() => ed.execute("style.set", { tone: "sepia" })).toThrow(/tone:/);
    ed.execute("history.undo");
    expect(ed.doc.style).toEqual({ cadence: 2, tone: "ink" });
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