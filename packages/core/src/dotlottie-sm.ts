import { nodeBounds, type Bounds } from "./geometry.js";
import type { Animation, AnimaDocument, SmCondition, SmInput, SmListener, SmState, SmTransition, StateMachine } from "./types.js";

// dotLottie v2 state machines (https://dotlottie.io/spec/2.0/#state-machine-format). What dotlottie-web does with
// them, measured: experiments/stage6/REPORT.md, finding 4.

type Json = Record<string, unknown>;

/** A clip as written to a/; loop null for the rest pose. */
export interface DotLottieClip {
  id: string;
  loop: Animation["loop"] | null;
}

/** Top-level nodes written as Lottie layers, and every layer's name (the exporter's Background included). */
export interface DotLottieLayers {
  nodes: Set<string>;
  names: string[];
}

const EVENTS: Record<SmListener["event"], string> = { click: "Click", down: "PointerDown", up: "PointerUp", enter: "PointerEnter", leave: "PointerExit" };
const COMPARE: Partial<Record<SmCondition["op"], string>> = { "==": "Equal", "!=": "NotEqual", ">": "GreaterThan", "<": "LessThan", ">=": "GreaterThanOrEqual", "<=": "LessThanOrEqual" };

/** The machine as dotLottie JSON, or null when it has no states. Everything not carried is warned. */
export function dotLottieStateMachine(doc: AnimaDocument, sm: StateMachine, clipOf: (animation: string | null) => DotLottieClip, layers: DotLottieLayers, warnings: string[]): Json | null {
  const warn = (msg: string) => warnings.push(`state machine "${sm.name}": ${msg}`);
  if (!sm.states.length) {
    warn("has no states, not exported");
    return null;
  }
  const names = uniqueNames(sm.states, warn);
  const inputs = new Map(sm.inputs.map((i) => [i.name, i]));
  const taken = new Set(inputs.keys());
  const done = new Map<string, string>();
  const cuts = new Set<string>();
  const label = (t: SmTransition) => `${t.from === "any" ? "any state" : (names.get(t.from) ?? t.from)} → ${names.get(t.to) ?? t.to}`;

  // dotLottie has no exit time: 1 on a play-once clip becomes a boolean that the clip's OnComplete sets.
  const completed = (st: SmState, t: SmTransition): Json[] | null => {
    const clip = clipOf(st.animation);
    if (!t.exitTime || clip.loop === null) return [];
    if (t.exitTime !== 1 || clip.loop !== "none") {
      warn(`transition ${label(t)} not exported: exitTime ${t.exitTime} on a ${clip.loop} clip (dotLottie carries only 1 on a play-once clip)`);
      return null;
    }
    let name = done.get(st.id);
    if (!name) {
      name = fresh(`${names.get(st.id)} done`, taken);
      done.set(st.id, name);
    }
    return [{ type: "Boolean", inputName: name, conditionType: "Equal", compareTo: true }];
  };

  const transitions = (st: SmState): Json[] =>
    sm.transitions.flatMap((t) => {
      if (t.from !== st.id && !(t.from === "any" && t.to !== st.id)) return [];
      if (!t.conditions.length && t.exitTime === null) return [];
      const to = names.get(t.to);
      if (!to) {
        warn(`transition ${label(t)} not exported: no such state`);
        return [];
      }
      const guards = t.conditions.map((c) => guard(c, inputs.get(c.input)));
      const bad = t.conditions.find((_, i) => !guards[i]);
      if (bad) {
        warn(`transition ${label(t)} not exported: no dotLottie guard for "${bad.input} ${bad.op}${bad.value === undefined ? "" : ` ${bad.value}`}"`);
        return [];
      }
      const exit = completed(st, t);
      if (!exit) return [];
      if (t.duration > 0) cuts.add(`${label(t)} ${t.duration} s`);
      return [{ type: "Transition", toState: to, guards: [...(guards as Json[]), ...exit] }];
    });

  const states = sm.states.map((st) => {
    const clip = clipOf(st.animation);
    const out = transitions(st);
    const doneInput = done.get(st.id);
    return {
      type: "PlaybackState",
      name: names.get(st.id),
      animation: clip.id,
      loop: clip.loop === "loop" || clip.loop === "pingpong",
      autoplay: true,
      ...(st.speed !== 1 ? { speed: st.speed } : {}),
      ...(doneInput ? { entryActions: [{ type: "SetBoolean", inputName: doneInput, value: false }] } : {}),
      transitions: out,
    };
  });
  if (cuts.size) warn(`crossfades play as cuts (dotLottie players switch animations at once): ${[...cuts].join(", ")}`);

  return {
    initial: names.get(sm.initial) ?? names.get(sm.states[0]!.id),
    states,
    interactions: [...interactions(doc, sm, inputs, layers, warn), ...[...done].map(([id, inputName]) => ({ type: "OnComplete", stateName: names.get(id), actions: [{ type: "SetBoolean", inputName, value: true }] }))],
    inputs: [
      ...sm.inputs.map((i) => (i.type === "trigger" ? { type: "Event", name: i.name } : i.type === "bool" ? { type: "Boolean", name: i.name, value: Boolean(i.value) } : { type: "Numeric", name: i.name, value: Number(i.value) })),
      ...[...done.values()].map((name) => ({ type: "Boolean", name, value: false })),
    ],
  };
}

function guard(c: SmCondition, input: SmInput | undefined): Json | null {
  if (!input) return null;
  if (input.type === "trigger") return c.op === "fired" ? { type: "Event", inputName: c.input } : null;
  const value = c.value ?? true;
  const conditionType = COMPARE[c.op];
  if (!conditionType) return null;
  if (input.type === "bool") return typeof value === "boolean" && (c.op === "==" || c.op === "!=") ? { type: "Boolean", inputName: c.input, conditionType, compareTo: value } : null;
  return typeof value === "number" ? { type: "Numeric", inputName: c.input, conditionType, compareTo: value } : null;
}

// Listeners sharing an event and a layer become one interaction, so their actions apply together as in the runtime.
function interactions(doc: AnimaDocument, sm: StateMachine, inputs: Map<string, SmInput>, layers: DotLottieLayers, warn: (msg: string) => void): Json[] {
  const out = new Map<string, { type: string; layerName: string; actions: Json[] }>();
  for (const l of sm.listeners) {
    const node = doc.nodes[l.nodeId];
    const what = `${l.event} listener on "${node?.name ?? l.nodeId}"`;
    if (!node) {
      warn(`${what} not exported: no such node`);
      continue;
    }
    if (!doc.root.includes(node.id)) {
      warn(`${what} not exported: dotLottie interactions target top-level layers only`);
      continue;
    }
    if (!layers.nodes.has(node.id)) {
      warn(`${what} not exported: the node is not exported as a layer`);
      continue;
    }
    const act = action(l, inputs.get(l.input));
    if (!act) {
      warn(`${what} not exported: no dotLottie action to ${l.action} the ${inputs.get(l.input)?.type ?? "missing"} input "${l.input}"`);
      continue;
    }
    const count = layers.names.filter((name) => name === node.name).length;
    if (count > 1) warn(`${count} layers are named "${node.name}": dotlottie-web takes its pointer events from one of them only`);
    const covering = coveredBy(doc, node.id, layers.nodes);
    if (covering.length)
      warn(`"${node.name}" is under layers whose boxes overlap it at rest (${covering.join(", ")}): dotlottie-web hit-tests layer boxes and gives it pointer events through them, RaveAnima only on its topmost shape`);
    const key = `${EVENTS[l.event]}\u0000${node.name}`;
    const entry = out.get(key) ?? { type: EVENTS[l.event], layerName: node.name, actions: [] };
    entry.actions.push(act);
    out.set(key, entry);
  }
  return [...out.values()];
}

function action(l: SmListener, input: SmInput | undefined): Json | null {
  if (!input) return null;
  if (input.type === "trigger") return { type: "Fire", inputName: l.input };
  if (l.action === "fire") return null;
  if (l.action === "toggle") return input.type === "bool" ? { type: "Toggle", inputName: l.input } : null;
  return input.type === "bool" ? { type: "SetBoolean", inputName: l.input, value: Boolean(l.value) } : { type: "SetNumeric", inputName: l.input, value: Number(l.value ?? 0) };
}

function uniqueNames(states: SmState[], warn: (msg: string) => void): Map<string, string> {
  const taken = new Set<string>();
  const renamed: string[] = [];
  const names = new Map(
    states.map((s) => {
      const name = fresh(s.name, taken);
      if (name !== s.name) renamed.push(`"${s.name}" as "${name}"`);
      return [s.id, name];
    }),
  );
  if (renamed.length) warn(`states renamed to unique names: ${renamed.join(", ")}`);
  return names;
}

// dotlottie-web sends a pointer event to every layer whose bounding box holds the point.
function coveredBy(doc: AnimaDocument, id: string, exported: Set<string>): string[] {
  const box = nodeBounds(doc, id);
  const overlaps = (b: Bounds | null) => !!box && !!b && b.x < box.x + box.width && box.x < b.x + b.width && b.y < box.y + box.height && box.y < b.y + b.height;
  return doc.root.slice(doc.root.indexOf(id) + 1).flatMap((above) => (exported.has(above) && overlaps(nodeBounds(doc, above)) ? [`"${doc.nodes[above]!.name}"`] : []));
}

function fresh(name: string, taken: Set<string>): string {
  let out = name;
  for (let n = 2; taken.has(out); n++) out = `${name} ${n}`;
  taken.add(out);
  return out;
}
