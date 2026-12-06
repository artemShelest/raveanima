import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { applyEase, createDocument, createEditor, cubicBezier, evaluate, evaluateFrame, exportDotLottie, exportLottie, exportSvg, lerpColor, localTime, nodeBounds, renderFrame, worldMatrix, type Ctx2D } from "../src/index.js";

describe("easing", () => {
  it("solves cubic-bezier endpoints and symmetry", () => {
    expect(cubicBezier(0.42, 0, 0.58, 1, 0)).toBe(0);
    expect(cubicBezier(0.42, 0, 0.58, 1, 1)).toBe(1);
    expect(cubicBezier(0.42, 0, 0.58, 1, 0.5)).toBeCloseTo(0.5, 4);
    expect(cubicBezier(0.42, 0, 1, 1, 0.25)).toBeLessThan(0.25);
  });
  it("hold steps and back overshoots", () => {
    expect(applyEase("hold", 0.99)).toBe(0);
    expect(applyEase("linear", 0.3)).toBe(0.3);
    const samples = Array.from({ length: 50 }, (_, i) => applyEase("backOut", i / 50));
    expect(Math.max(...samples)).toBeGreaterThan(1);
  });
});

describe("colour", () => {
  it("interpolates in RGBA", () => {
    expect(lerpColor("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(lerpColor("#ff000000", "#ff0000", 1)).toBe("#ff0000");
  });
});

describe("editor commands", () => {
  it("adds, updates, undoes and redoes", () => {
    const ed = createEditor();
    const { id } = ed.execute<{ id: string }>("node.add", { type: "rect", props: { width: 100, height: 50, fill: "#00ff00", transform: { x: 200, y: 100 } } });
    expect(ed.doc.nodes[id]!.type).toBe("rect");
    expect(nodeBounds(ed.doc, id)).toEqual({ x: 150, y: 75, width: 100, height: 50 });
    ed.execute("node.update", { id, props: { transform: { rotation: 90 } } });
    expect(ed.doc.nodes[id]!.transform.x).toBe(200);
    expect(ed.doc.nodes[id]!.transform.rotation).toBe(90);
    ed.undo();
    expect(ed.doc.nodes[id]!.transform.rotation).toBe(0);
    ed.redo();
    expect(ed.doc.nodes[id]!.transform.rotation).toBe(90);
  });

  it("rejects bad params with a readable message and leaves the doc untouched", () => {
    const ed = createEditor();
    expect(() => ed.execute("node.add", { type: "rect", props: { widht: 10 } })).toThrow(/widht/);
    expect(() => ed.execute("node.add", { type: "ellipse", props: { cornerRadius: 4 } })).toThrow(/does not apply/);
    expect(Object.keys(ed.doc.nodes)).toHaveLength(0);
    expect(() => ed.execute("nod.add")).toThrow(/Unknown command/);
  });

  const ink = { type: "solid", color: "#202020" };
  it.each([
    [{ fill: { color: "#202020" } }, { fill: ink }],
    [{ stroke: { color: "#202020", width: 3 } }, { stroke: { paint: ink, width: 3 } }],
    [{ stroke: { paint: { color: "#202020" } } }, { stroke: { paint: ink, width: 2 } }],
    [{ fill: { type: "linear", color: "#202020" } }, /props\.fill: expects .*\{type:"linear",from,to,stops.*\(from: /],
    [{ stroke: { color: "#202020", width: -1 } }, /props\.stroke: expects .*\(width: /],
    [{ stroke: { color: "#202020", paint: "#ffffff" } }, /props\.stroke: expects .*give paint or color, not both/],
  ])("normalises solid paint shorthand %j or names the expected shape", (props, expected) => {
    const ed = createEditor();
    if (expected instanceof RegExp) return void expect(() => ed.execute("node.add", { type: "rect", props })).toThrow(expected);
    const { id } = ed.execute<{ id: string }>("node.add", { type: "rect", props });
    expect(ed.doc.nodes[id]).toMatchObject(expected);
  });

  it("coalesces a drag into one undo step", () => {
    const ed = createEditor();
    const { id } = ed.execute<{ id: string }>("node.add", { type: "ellipse" });
    for (let x = 0; x < 10; x++) ed.execute("node.update", { id, props: { transform: { x } } }, { historyKey: "drag-1" });
    expect(ed.history().undo).toHaveLength(2);
    ed.undo();
    expect(ed.doc.nodes[id]!.transform.x).toBe(0);
  });

  it("batch is atomic", () => {
    const ed = createEditor();
    expect(() =>
      ed.batch([
        { command: "node.add", params: { type: "rect" } },
        { command: "node.update", params: { id: "nope", props: {} } },
      ]),
    ).toThrow();
    expect(Object.keys(ed.doc.nodes)).toHaveLength(0);
    ed.batch([{ command: "node.add", params: { type: "rect" } }, { command: "node.add", params: { type: "star" } }]);
    expect(ed.history().undo).toHaveLength(1);
  });

  it("groups and ungroups while keeping world placement", () => {
    const ed = createEditor();
    const a = ed.execute<{ id: string }>("node.add", { type: "rect", props: { transform: { x: 100, y: 100 } } }).id;
    const b = ed.execute<{ id: string }>("node.add", { type: "rect", props: { transform: { x: 300, y: 100 } } }).id;
    const before = nodeBounds(ed.doc, a);
    const g = ed.execute<{ id: string }>("node.group", { ids: [a, b] }).id;
    ed.execute("node.update", { id: g, props: { transform: { x: 50, rotation: 30 } } });
    const moved = nodeBounds(ed.doc, a)!;
    ed.execute("node.ungroup", { id: g });
    const after = nodeBounds(ed.doc, a)!;
    expect(after.x).toBeCloseTo(moved.x, 3);
    expect(after.y).toBeCloseTo(moved.y, 3);
    expect(before).not.toEqual(moved);
    expect(ed.doc.root).toEqual([a, b]);
  });
});

describe("animation", () => {
  function bouncing() {
    const ed = createEditor();
    const id = ed.execute<{ id: string }>("node.add", { type: "ellipse", props: { transform: { x: 100, y: 100 } } }).id;
    ed.execute("anim.new", { name: "Move", duration: 2 });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time: 0, ease: "linear" });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time: 1, value: 300 });
    ed.execute("keyframe.set", { nodeId: id, prop: "fill.color", time: 0, value: "#000000", ease: "linear" });
    ed.execute("keyframe.set", { nodeId: id, prop: "fill.color", time: 2, value: "#ffffff" });
    return { ed, id };
  }

  it("evaluates tracks without mutating the rest pose", () => {
    const { ed, id } = bouncing();
    const mid = evaluate(ed.doc, 0.5);
    expect(mid.nodes[id]!.transform.x).toBeCloseTo(200);
    expect((mid.nodes[id]!.fill as { color: string }).color).toBe("#404040");
    expect(evaluate(ed.doc, 5).nodes[id]!.transform.x).toBe(300); // looped: 5s -> 1s
    expect(ed.doc.nodes[id]!.transform.x).toBe(100);
  });

  it("loops and ping-pongs", () => {
    const anim = { id: "a", name: "", duration: 2, loop: "loop" as const, tracks: [] };
    expect(localTime(anim, 5)).toBe(1);
    expect(localTime({ ...anim, loop: "pingpong" }, 3)).toBe(1);
    expect(localTime({ ...anim, loop: "none" }, 3)).toBe(2);
  });

  it.each([
    [25, "loop", 1, 0.2, 1, 30, 20],
    [30, "loop", 1, 0.3, 1, 69, 20],
    [30, "pingpong", 1, 0.3, 1, 51, 20],
    [60, "pingpong", 1, 0.3, 1, 102, 20],
    [30, "loop", 1.5, 0.2, 2, 51, 20],
    [30, "loop", 0.8, 0.4, 1, 72, 10],
  ] as const)("at %i fps a %s clip of %ss with a hold key at %ss, on %is, shows on wrapped frame %i x = %i", (fps, loop, duration, key, cadence, frame, x) => {
    const ed = createEditor(createDocument({ fps }));
    ed.execute("style.set", { cadence });
    const id = ed.execute<{ id: string }>("node.add", { type: "rect" }).id;
    ed.execute("anim.new", { duration, loop });
    for (const [time, value] of [[0, 10], [key, 20], [duration, 30]]) ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time, value, ease: "hold" });
    expect(evaluateFrame(ed.doc, frame / fps).nodes[id]!.transform.x).toBe(x);
  });

  it("morphs paths with equal point counts", () => {
    const ed = createEditor();
    const pts = (y: number) => [
      { x: 0, y },
      { x: 100, y },
    ];
    const id = ed.execute<{ id: string }>("node.add", { type: "path", props: { points: pts(0), closed: false } }).id;
    ed.execute("anim.new", {});
    ed.execute("keyframe.set", { nodeId: id, prop: "points", time: 0, ease: "linear" });
    ed.execute("keyframe.set", { nodeId: id, prop: "points", time: 1, value: pts(50) });
    const n = evaluate(ed.doc, 0.5).nodes[id] as { points: { y: number }[] };
    expect(n.points[1]!.y).toBe(25);
  });

  it("deleting a node removes its tracks", () => {
    const { ed, id } = bouncing();
    ed.execute("node.delete", { ids: [id] });
    expect(ed.doc.animations[0]!.tracks).toHaveLength(0);
  });
});

describe("retime, pivot and inspect", () => {
  function keyed() {
    const ed = createEditor();
    const id = ed.execute<{ id: string }>("node.add", { type: "rect", props: { fill: "#ff0000", transform: { x: 100, y: 100 } } }).id;
    ed.execute("anim.new", { duration: 2 });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time: 0.5, value: 120 });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time: 2, value: 300 });
    ed.execute("keyframe.set", { nodeId: id, prop: "fill.color", time: 1, value: "#00ff00" });
    return { ed, id };
  }
  const times = (ed: ReturnType<typeof createEditor>) => ed.doc.animations[0]!.tracks.map((t) => t.keys.map((k) => k.time));

  it.each([
    [true, [[1, 4], [2]]],
    [false, [[0.5, 2], [1]]],
  ])("anim.update duration 4 with scaleKeys %s gives key times %j", (scaleKeys, expected) => {
    const { ed } = keyed();
    ed.execute("anim.update", { duration: 4, scaleKeys });
    expect(times(ed)).toEqual(expected);
    expect(ed.doc.animations[0]!.duration).toBe(4);
  });

  it.each([
    ["anim.update", () => ({ scaleKeys: true }), /duration/],
    ["node.setPivot", (id: string) => ({ id, originX: 10 }), /non-zero transform.scaleX/],
    ["track.repeat", (id: string) => ({ nodeId: id, prop: "fill.color" }), /key at least two times first/],
    ["track.repeat", (id: string) => ({ nodeId: id, prop: "transform.x", until: 9 }), /raise the duration/],
  ])("%s rejects an edit it cannot honour and names the fix", (command, params, error) => {
    const { ed, id } = keyed();
    ed.execute("node.update", { id, props: { transform: { scaleX: 0 } } });
    expect(() => ed.execute(command, params(id))).toThrow(error);
  });

  it.each([
    { rotation: 30, scaleX: 2, scaleY: 0.5, originX: 20, originY: -40 },
    { rotation: -135, scaleX: -1, scaleY: 1.5, originX: -15, originY: 25 },
  ])("node.setPivot keeps the world placement and the animated path: %j", ({ rotation, scaleX, scaleY, originX, originY }) => {
    const { ed, id } = keyed();
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.y", time: 1, value: 50 });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.originX", time: 1, value: 12 });
    const second = ed.execute<{ id: string }>("anim.new", { duration: 1 }).id;
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time: 0.5, value: 160 });
    ed.execute("node.update", { id, props: { transform: { rotation, scaleX, scaleY, originX: 5, originY: 5 } } });
    const g = ed.execute<{ id: string }>("node.group", { ids: [id] }).id;
    ed.execute("node.update", { id: g, props: { transform: { x: 40, rotation: 20, scaleX: 1.3 } } });
    const first = ed.doc.animations[0]!.id;
    const sample = () => [worldMatrix(ed.doc, id), ...[0.5, 1, 2].map((t) => worldMatrix(evaluate(ed.doc, t, first), id)), worldMatrix(evaluate(ed.doc, 0.5, second), id)];
    const before = sample();
    ed.execute("node.setPivot", { id, originX, originY });
    expect(ed.doc.nodes[id]!.transform).toMatchObject({ originX, originY });
    sample().forEach((m, i) => m.forEach((v, j) => expect(v).toBeCloseTo(before[i]![j]!, 6)));
    ed.undo();
    expect(ed.doc.nodes[id]!.transform).toMatchObject({ originX: 5, originY: 5 });
  });

  it.each([
    ["cycle", [[0, 0, "easeIn"], [0.5, 20, "easeOut"], [1, 0, "linear"]], [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], [0, 20, 0, 20, 0, 20, 0, 20], [[0.2, 1.2], [0.7, 2.7]]],
    ["pingpong", [[0, 0, "easeIn"], [1, 20, "linear"]], [0, 1, 2, 3], [0, 20, 0, 20], [[0.2, 1.8], [0.2, 2.2]]],
  ] as const)("track.repeat %s until 3.5s appends the repeated keys and replays the cycle's phases", (mode, frames, times, values, phases) => {
    const ed = createEditor();
    const id = ed.execute<{ id: string }>("node.add", { type: "rect" }).id;
    ed.execute("anim.new", { duration: 4, loop: "none" });
    for (const [time, value, ease] of frames) ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time, value, ease });
    ed.execute("track.repeat", { nodeId: id, prop: "transform.x", until: 3.5, mode });
    const anim = ed.doc.animations[0]!;
    expect(anim.tracks[0]!.keys.map((k) => [k.time, k.value])).toEqual(times.map((t, i) => [t, values[i]]));
    expect(anim).toMatchObject({ duration: 4, loop: "none" });
    const x = (t: number) => evaluate(ed.doc, t).nodes[id]!.transform.x;
    for (const [first, later] of phases) expect(x(later)).toBeCloseTo(x(first), 6);
  });

  it("track.repeat adds nothing when the keys already reach until", () => {
    const { ed, id } = keyed();
    const before = ed.doc.animations[0]!.tracks[0]!.keys.map((k) => k.time);
    expect(ed.execute("track.repeat", { nodeId: id, prop: "transform.x" })).toEqual({ keys: 2, added: 0 });
    expect(ed.doc.animations[0]!.tracks[0]!.keys.map((k) => k.time)).toEqual(before);
  });

  it("doc.inspect reports local transforms, paints and key values", () => {
    const { ed, id } = keyed();
    ed.execute("node.update", { id, props: { transform: { rotation: 12.345, scaleX: 0.04, originY: 10 } } });
    const p = ed.execute<{ id: string }>("node.add", { type: "path", props: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], fill: null, stroke: { color: "#202020", width: 3 } } }).id;
    ed.execute("keyframe.set", { nodeId: p, prop: "points", time: 0 });
    const out = ed.execute<{ nodes: { id: string; transform: unknown }[]; animations: { tracks: { prop: string; values: unknown[] }[] }[] }>("doc.inspect");
    expect(out.nodes.find((n) => n.id === id)!.transform).toEqual({ x: 100, y: 100, rotation: 12.3, scaleX: 0.04, scaleY: 1, originX: 0, originY: 10 });
    expect(out.nodes.find((n) => n.id === p)).toMatchObject({ fill: null, stroke: { color: "#202020", width: 3 } });
    expect(out.animations[0]!.tracks.map((t) => t.values)).toEqual([[120, 300], ["#00ff00"], [2]]);
  });
});

describe("export", () => {
  it("writes valid-looking Lottie with eased keyframes", () => {
    const ed = createEditor();
    const id = ed.execute<{ id: string }>("node.add", { type: "rect", props: { transform: { x: 100, y: 100 } } }).id;
    ed.execute("anim.new", { duration: 1 });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time: 0, ease: "easeIn" });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time: 1, value: 500 });
    const l = exportLottie(ed.doc) as { op: number; fr: number; layers: { shapes: { it: { ty: string; p?: { a: number; k: unknown } }[] }[] }[] };
    expect(l.fr).toBe(60);
    expect(l.op).toBe(60);
    const tr = l.layers[0]!.shapes[0]!.it.find((i) => i.ty === "tr")!;
    expect(tr.p!.a).toBe(1);
    const keys = tr.p!.k as { t: number; s: number[]; o?: { x: number[] } }[];
    expect(keys).toHaveLength(2); // y is static, so the x keys keep their easing instead of being baked
    expect(keys[0]!.s).toEqual([100, 100]);
    expect(keys[0]!.o!.x[0]).toBe(0.42);
    expect(keys[1]!.t).toBe(60);
    expect(JSON.parse(JSON.stringify(l))).toBeTruthy();
  });

  it.each([
    { clips: ["Idle"], machine: false, loop: "loop", expected: [] },
    { clips: ["Idle", "Alert", "Hoot"], machine: true, loop: "loop", expected: [/^2 other clips not exported: Alert, Hoot/, /^state machine "Owl" not exported/] },
    { clips: ["Idle"], machine: false, loop: "none", expected: [/^"Idle" plays once/] },
  ])("warns about what Lottie cannot hold: $clips.length clip(s), machine $machine, loop $loop", ({ clips, machine, loop, expected }) => {
    const ed = createEditor();
    ed.execute("node.add", { type: "rect" });
    for (const name of clips) ed.execute("anim.new", { name, loop });
    if (machine) ed.execute("sm.new", { name: "Owl" });
    const warnings: string[] = [];
    exportLottie(ed.doc, "Idle", warnings);
    expect(warnings).toEqual(expected.map((re) => expect.stringMatching(re)));
  });

  const unzipDotLottie = (zip: Uint8Array) => {
    const files = unzipSync(zip);
    return { files, json: (path: string) => JSON.parse(strFromU8(files[path]!)) as Record<string, unknown> };
  };

  it("packs every clip into one dotLottie, the active clip initial, each image once", () => {
    const ed = createEditor();
    ed.execute("node.add", { type: "image", props: { src: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E", width: 10, height: 10 } });
    const ids = ["Idle", "Alert", "Hoot"].map((name) => ed.execute<{ id: string }>("anim.new", { name }).id);
    ed.execute("anim.select", { id: "Alert" });
    ed.execute("sm.new", { name: "Owl", idleAnimation: "Idle" });
    const r = ed.execute<{ dotlottie: string; warnings: string[] }>("export.dotlottie", {});
    const { files, json } = unzipDotLottie(Uint8Array.from(atob(r.dotlottie), (c) => c.charCodeAt(0)));
    expect(json("manifest.json")).toMatchObject({ version: "2", animations: ids.map((id) => ({ id })), initial: { animation: ids[1] } });
    expect(ids.map((id) => json(`a/${id}.json`).nm)).toEqual(["Idle", "Alert", "Hoot"].map((name) => `${ed.doc.name} - ${name}`));
    expect(Object.keys(files).filter((f) => f.startsWith("i/"))).toEqual(["i/img_1.svg"]);
    for (const id of ids) expect(json(`a/${id}.json`).assets).toEqual([expect.objectContaining({ u: "/i/", p: "img_1.svg", e: 0 })]);
    expect(r.warnings).toEqual([expect.stringMatching(/^state machine "Owl" is s\d+: dotlottie-web runs it only when/)]);
  });

  it("maps a state machine to dotLottie and warns about what it cannot carry", () => {
    const ed = createEditor();
    const owl = ed.execute<{ id: string }>("node.add", { type: "rect", props: { name: "Owl" } }).id;
    const branch = ed.execute<{ id: string }>("node.add", { type: "group", props: { name: "Branch" } }).id;
    const leaf = ed.execute<{ id: string }>("node.add", { type: "rect", parent: branch, props: { name: "Leaf" } }).id;
    const hidden = ed.execute<{ id: string }>("node.add", { type: "rect", props: { name: "Owl", visible: false } }).id;
    const [idle, alert, hoot] = (["loop", "none", "none"] as const).map((loop, i) => ed.execute<{ id: string }>("anim.new", { name: ["Idle", "Alert", "Hoot"][i], loop, duration: 0.5 }).id);
    const sm = ed.execute<{ id: string }>("sm.new", { name: "Owl", idleAnimation: "Idle" }).id;
    ed.execute("sm.addInput", { name: "hover", type: "bool" });
    ed.execute("sm.addInput", { name: "level", type: "number", value: 2 });
    ed.execute("sm.addInput", { name: "hoot", type: "trigger" });
    ed.execute("sm.addState", { name: "Alert", animation: "Alert" });
    ed.execute("sm.addState", { name: "Hoot", animation: "Hoot", speed: 2 });
    const go = (from: string, to: string, conditions: object[], duration: number, exitTime: number | null = null) => ed.execute("sm.addTransition", { from, to, conditions, duration, exitTime });
    go("Idle", "Alert", [{ input: "hover", value: true }], 0.25);
    go("Alert", "Idle", [{ input: "hover", value: false }], 0);
    go("any", "Hoot", [{ input: "hoot", op: "fired" }], 0);
    go("Hoot", "Alert", [{ input: "hover", value: true }], 0, 1);
    go("Hoot", "Idle", [{ input: "hover", value: false }], 0, 1);
    go("Alert", "Hoot", [{ input: "level", op: ">=", value: 3 }], 0);
    go("Alert", "Idle", [{ input: "hover", op: ">", value: 1 }], 0);
    go("Idle", "Hoot", [], 0, 0.5);
    ed.execute("sm.addListener", { nodeId: owl, event: "enter", input: "hover", action: "set", value: true });
    ed.execute("sm.addListener", { nodeId: owl, event: "leave", input: "hover", action: "set", value: false });
    ed.execute("sm.addListener", { nodeId: owl, event: "click", input: "hoot" });
    ed.execute("sm.addListener", { nodeId: owl, event: "click", input: "level", action: "set", value: 3 });
    ed.execute("sm.addListener", { nodeId: leaf, event: "down", input: "hover", action: "toggle" });
    ed.execute("sm.addListener", { nodeId: hidden, event: "up", input: "hoot" });
    const warnings: string[] = [];
    const { json } = unzipDotLottie(exportDotLottie(ed.doc, warnings));

    expect(json("manifest.json")).toMatchObject({ animations: [{ id: idle }, { id: alert }, { id: hoot }], stateMachines: [{ id: sm, name: "Owl" }], initial: { animation: hoot, stateMachine: sm } });
    const bool = (inputName: string, compareTo: boolean) => ({ type: "Boolean", inputName, conditionType: "Equal", compareTo });
    const toHoot = { type: "Transition", toState: "Hoot", guards: [{ type: "Event", inputName: "hoot" }] };
    const state = (name: string, animation: string | undefined, loop: boolean) => ({ type: "PlaybackState", name, animation, loop, autoplay: true });
    expect(json(`s/${sm}.json`)).toEqual({
      initial: "Idle",
      states: [
        { ...state("Idle", idle, true), transitions: [{ type: "Transition", toState: "Alert", guards: [bool("hover", true)] }, toHoot] },
        {
          ...state("Alert", alert, false),
          transitions: [{ type: "Transition", toState: "Idle", guards: [bool("hover", false)] }, toHoot, { type: "Transition", toState: "Hoot", guards: [{ type: "Numeric", inputName: "level", conditionType: "GreaterThanOrEqual", compareTo: 3 }] }],
        },
        {
          ...state("Hoot", hoot, false),
          speed: 2,
          entryActions: [{ type: "SetBoolean", inputName: "Hoot done", value: false }],
          transitions: [
            { type: "Transition", toState: "Alert", guards: [bool("hover", true), bool("Hoot done", true)] },
            { type: "Transition", toState: "Idle", guards: [bool("hover", false), bool("Hoot done", true)] },
          ],
        },
      ],
      interactions: [
        { type: "PointerEnter", layerName: "Owl", actions: [{ type: "SetBoolean", inputName: "hover", value: true }] },
        { type: "PointerExit", layerName: "Owl", actions: [{ type: "SetBoolean", inputName: "hover", value: false }] },
        { type: "Click", layerName: "Owl", actions: [{ type: "Fire", inputName: "hoot" }, { type: "SetNumeric", inputName: "level", value: 3 }] },
        { type: "OnComplete", stateName: "Hoot", actions: [{ type: "SetBoolean", inputName: "Hoot done", value: true }] },
      ],
      inputs: [
        { type: "Boolean", name: "hover", value: false },
        { type: "Numeric", name: "level", value: 2 },
        { type: "Event", name: "hoot" },
        { type: "Boolean", name: "Hoot done", value: false },
      ],
    });
    expect(warnings).toEqual([
      expect.stringMatching(/^state machine "Owl": transition Idle → Hoot not exported: exitTime 0.5 on a loop clip/),
      expect.stringMatching(/^state machine "Owl": transition Alert → Idle not exported: no dotLottie guard for "hover > 1"/),
      'state machine "Owl": crossfades play as cuts (dotLottie players switch animations at once): Idle → Alert 0.25 s',
      expect.stringMatching(/^state machine "Owl": "Owl" is under layers whose boxes overlap it at rest \("Branch"\): dotlottie-web/),
      expect.stringMatching(/^state machine "Owl": down listener on "Leaf" not exported: dotLottie interactions target top-level layers only/),
      expect.stringMatching(/^state machine "Owl": up listener on "Owl" not exported: the node is not exported as a layer/),
      expect.stringMatching(/^state machine "Owl" is s\d+: dotlottie-web runs it only when the page passes stateMachineId/),
    ]);
  });

  it.each([
    { ids: ["a b", "a2"], files: ["clip-1", "a2"] },
    { ids: ["x", "x"], files: ["x", "clip-2"] },
    { ids: ["Idle", "idle", "clip-3"], files: ["Idle", "clip-2", "clip-3"] },
    { ids: ["x", "X", "clip-2"], files: ["x", "clip-3", "clip-2"] },
  ])("names each clip's dotLottie file safely and uniquely ignoring case: $ids", ({ ids, files }) => {
    const ed = createEditor();
    for (const id of ids) ed.execute("anim.new", { name: id });
    ed.doc.animations.forEach((a, i) => (a.id = ids[i]!));
    ed.doc.activeAnimation = null;
    const warnings: string[] = [];
    const { json } = unzipDotLottie(exportDotLottie(ed.doc, warnings));
    expect(json("manifest.json")).toMatchObject({ animations: files.map((id) => ({ id })), initial: { animation: files[0] } });
    expect(files.map((f) => json(`a/${f}.json`).nm)).toEqual(ids.map((name) => `${ed.doc.name} - ${name}`));
    expect(warnings).toEqual([expect.stringMatching(/^animation ids renamed to name dotLottie files/)]);
  });

  it("names state machine files safely and starts none that is not exported", () => {
    const ed = createEditor();
    ed.execute("anim.new", { name: "Idle" });
    ed.execute("sm.new", { name: "Empty" });
    ed.execute("sm.new", { name: "Main", idleAnimation: "Idle" });
    ed.doc.stateMachines[0]!.states = [];
    ed.doc.stateMachines[1]!.id = "main sm";
    const warnings: string[] = [];
    const { json } = unzipDotLottie(exportDotLottie(ed.doc, warnings));
    const manifest = json("manifest.json");
    expect(manifest).toMatchObject({ stateMachines: [{ id: "sm-1", name: "Main" }] });
    expect(manifest.initial).toEqual({ animation: ed.doc.animations[0]!.id });
    expect(json("s/sm-1.json")).toMatchObject({ initial: "Idle" });
    expect(warnings).toEqual([
      'state machine "Empty": has no states, not exported',
      'state machine ids renamed to name dotLottie files: "main sm" as sm-1',
      expect.stringMatching(/^state machine "Main" is sm-1: dotlottie-web runs it only when/),
    ]);
  });

  it("bakes pingpong as the clip then its mirror: eases reversed, a reversed hold switching right after its start, keys past a cut end per frame", () => {
    const ed = createEditor();
    const id = ed.execute<{ id: string }>("node.add", { type: "rect" }).id;
    ed.execute("anim.new", { duration: 1, loop: "pingpong" });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time: 0, value: 0, ease: "easeIn" });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.x", time: 1, value: 100 });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.rotation", time: 0, value: 0, ease: "hold" });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.rotation", time: 0.5, value: 90 });
    ed.execute("anim.new", { name: "Cut", loop: "pingpong" });
    for (const [time, value] of [[0, 0], [0.5, 100], [2, 200]]) ed.execute("keyframe.set", { nodeId: id, prop: "transform.rotation", time, value, ease: "hold" });
    ed.execute("anim.update", { duration: 1.01 });
    ed.execute("anim.new", { name: "Near", duration: 1.0083, loop: "pingpong" });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.rotation", time: 0, value: 0, ease: "hold" });
    ed.execute("keyframe.set", { nodeId: id, prop: "transform.rotation", time: 0.5, value: 90 });
    type Key = { t: number; s: number[]; h?: number; o?: { x: number[] }; i?: { x: number[] } };
    const lottie = (anim: string) => {
      const l = exportLottie(ed.doc, anim) as { op: number; layers: { shapes: { it: { ty: string; p: { k: Key[] }; r: { k: Key[] } }[] }[] }[] };
      return { op: l.op, tr: l.layers[0]!.shapes[0]!.it.find((i) => i.ty === "tr")! };
    };
    const { op, tr } = lottie("Animation");
    expect(op).toBe(120);
    expect(tr.p.k.map((k) => [k.t, k.s[0]])).toEqual([[0, 0], [60, 100], [120, 0]]);
    expect([tr.p.k[1]!.o!.x[0], tr.p.k[1]!.i!.x[0]]).toEqual([0, 0.58]);
    expect(tr.r.k.map((k) => [k.t, k.s[0], k.h])).toEqual([[0, 0, 1], [30, 90, undefined], [90, 90, 1], [90.01, 0, undefined]]);
    const cut = lottie("Cut");
    expect(cut.op).toBe(121);
    expect(cut.tr.r.k.find((k) => k.t === 92)!.s[0]).toBe(0);
    expect(Math.max(...cut.tr.r.k.map((k) => k.t))).toBeLessThanOrEqual(cut.op);
    // The reflected hold boundary falls at frame 90.996: frame 91 must already show the value before it.
    expect(lottie("Near").tr.r.k.filter((k) => k.t <= 91).at(-1)!.s[0]).toBe(0);
  });

  it("writes SVG", () => {
    const ed = createEditor();
    ed.execute("node.add", { type: "star", props: { fill: "#FF3B2E" } });
    const svg = exportSvg(ed.doc);
    expect(svg).toMatch(/^<svg/);
    expect(svg).toContain("<path");
  });

  it("renders through a Canvas2D-like context", () => {
    const calls: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k: string) => (k in t ? t[k] : (...a: unknown[]) => (calls.push(k), k.startsWith("create") ? { addColorStop() {} } : undefined)),
      set: (t, k: string, v) => ((t[k] = v), true),
    }) as unknown as Ctx2D;
    const ed = createEditor();
    ed.execute("node.add", { type: "rect" });
    renderFrame(ctx, ed.doc, 0);
    expect(calls).toContain("fillRect");
    expect(calls).toContain("bezierCurveTo");
    expect(calls).toContain("fill");
  });
});
