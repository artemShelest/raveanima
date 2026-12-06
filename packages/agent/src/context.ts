import { GUIDE, type Editor } from "@raveanima/core";
import { z } from "zod";
import { scopeLine } from "./scope.js";

export const ALLOWED_COMMANDS = [
  "node.add",
  "node.update",
  "node.updateMany",
  "node.delete",
  "node.group",
  "node.reparent",
  "node.setPivot",
  "anim.new",
  "anim.update",
  "keyframe.set",
  "keyframe.delete",
  "keyframe.setEase",
  "keyframe.move",
  "track.delete",
  "track.repeat",
  "anim.preset",
  "camera.setup",
  "style.set",
] as const;

export const PLAN_EXAMPLE = `{"steps":[{"command":"node.add","ref":"cat","params":{"type":"group","props":{"name":"Cat","transform":{"x":480,"y":300}}}},
 {"command":"node.add","ref":"","params":{"type":"ellipse","parent":"$cat","props":{"name":"Body","width":160,"height":90,"fill":"#F2A541","stroke":{"color":"#202020","width":4}}}},
 {"command":"node.add","ref":"tail","params":{"type":"path","parent":"$cat","props":{"name":"Tail","transform":{"x":75,"y":0},"points":[{"x":0,"y":0},{"x":50,"y":-50}],"fill":null,"stroke":{"color":"#202020","width":4}}}},
 {"command":"anim.new","ref":"","params":{"loop":"none","duration":6}},
 {"command":"keyframe.set","ref":"","params":{"nodeId":"$tail","prop":"transform.rotation","time":0,"value":0}},
 {"command":"keyframe.set","ref":"","params":{"nodeId":"$tail","prop":"transform.rotation","time":1,"value":-30}}]}`;

export const CAMERA_EXAMPLE = `{"steps":[{"command":"camera.setup","ref":"cam","params":{}},
 {"command":"keyframe.set","ref":"","params":{"nodeId":"$cam","prop":"transform.x","time":0,"value":480}},
 {"command":"keyframe.set","ref":"","params":{"nodeId":"$cam","prop":"transform.x","time":6,"value":330}}]}`;

const RULES = `You edit a RaveAnima vector animation document. Reply with a JSON plan of commands; the harness runs
the whole plan atomically. If a step fails nothing is applied and you get the error to fix.

Rules:
- Build objects from native nodes (group, rect, ellipse, polygon, star, path). Give every node a descriptive name.
- Group the parts of each object (for a character: head, body, legs, tail), each movable part its own node or group.
- A child's transform is relative to its parent group. transform.x/y is where the pivot lands; the pivot is
  transform.originX/originY in the node's local coords. Local (0,0) is the centre of a rect, ellipse, polygon or
  star; for a path it is the origin of its point coordinates, for a group the origin of its children's coords.
  For a part that swings, use node.setPivot to put its pivot at the joint (a tail's base, a head's neck), in
  those local coords; it keeps the part in place.
- A group's transform.x/y moves all its children. Either place the group with x/y and draw its children in local
  coords around (0,0), or leave the group at (0,0) and draw its children in artboard coords; never both, or the
  offsets add up and the object leaves the artboard.
- Edit relative to the existing scene: refer to existing nodes and animations by the ids listed in the scene.
  Never delete or recreate nodes the request does not mention.
- Animate only what the request asks to move: no idle or ambient motion unless asked. Rotation is in degrees.
- The scene is a linear shot. When motion is first requested and no animation exists, create it with anim.new
  {"loop":"none","duration":6} (anim.preset would create a looping clip); after that, add all motion to the active
  animation, never another clip.
- Ongoing motion (wag, breathing, blinking): key one cycle whose last value equals its first, then track.repeat
  it to the shot end. One-off motion (turn toward something, stand up): key it once; it holds its last value to
  the end of the shot.
- keyframe.set keeps the track's other keys. To replace or redo motion on a property, first track.delete that
  property's track, then key the new motion.
- To make one ongoing motion slower or faster, rebuild its track: track.delete it, key one longer (slower) or
  shorter (faster) cycle, and track.repeat it. anim.update scaleKeys scales every key in the clip and the shot
  length, so use it only to make the whole shot slower or faster.
- Camera: pan and zoom move the camera, never the scene's parts. First run camera.setup (safe to repeat; it
  returns the camera group's id), then key only its transform.x/y or transform.scaleX/scaleY in the active
  animation, at times within the shot. Its transform.x/y are not 0: key a pan from its current x/y (camera.setup
  puts them at the artboard centre), and lower x to pan right. Zoom is about its pivot; to zoom on a
  stated point, first node.setPivot the camera to that point (its local coords are artboard coords).
  Key the first value at the camera's current x/y and keep the requested subject in shot: lowering x by d moves
  everything d to the left on screen. Example: a car drawn at x 600..760 on a 960x540 artboard, panned right with
  the car in shot to the end (on screen at x 450..610 at 6 s), in a scene with an active animation:
${CAMERA_EXAMPLE}
- When the scene has a camera (scene "camera"), add new scene nodes inside it (parent: its id).
- To change the look of the whole scene as drawn (hand-drawn cadence, line boil, render all of it in black-and-white
  ink or greyscale) use style.set; never recolour, retime or redraw the scene for it.
- "Draw with ink strokes / ink lines", outlines, grey shading, accent colours or a palette describe paints, not a
  tone: set fill and stroke on the nodes and do not set a style.set tone (ink or mono would repaint the lines,
  accents and shading black, white or grey).
- Use only the commands listed under "Commands". The guide below is shared with other tools: here image nodes,
  "src", doc.new, exports, renders, command_batch, node.copy/paste and import.svg are unavailable, and your plan
  is the batch.
- Draw everything the request asks for in this one plan: every new part a shape or path with its size or points
  and a visible fill or stroke. A group draws only through its children; never add an empty group or a placeholder.

Plan format (a cat whose tail turns):
${PLAN_EXAMPLE}
"ref" binds the id the command returns (node.add, node.group, anim.new); use "" when no later step needs it.
Any later param value "$name" is replaced by that id. A "$name" must be bound by an earlier step's "ref".
Use refs for nodes this plan creates and real ids (n1, a1) for existing ones.`;

export function systemPrompt(ed: Editor): string {
  return `${RULES}\n\n${GUIDE}\n## Commands\n${commandReference(ed)}\n`;
}

export function commandReference(ed: Editor): string {
  return ALLOWED_COMMANDS.map((id) => {
    const def = ed.command(id);
    return `- ${id} ${paramSignature(def.params)}: ${def.description}`;
  }).join("\n");
}

interface JsonSchema {
  type?: string | string[];
  enum?: unknown[];
  items?: JsonSchema;
  anyOf?: JsonSchema[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
}

function paramSignature(params: z.ZodType): string {
  const schema = z.toJSONSchema(params, { io: "input", unrepresentable: "any" }) as JsonSchema;
  const required = new Set(schema.required ?? []);
  const fields = Object.entries(schema.properties ?? {}).map(([name, s]) => `${name}${required.has(name) ? "" : "?"}: ${typeName(s)}`);
  return `{${fields.join(", ")}}`;
}

function typeName(s: JsonSchema): string {
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join("|");
  if (s.anyOf) return [...new Set(s.anyOf.map(typeName))].join("|");
  if (s.type === "array") return `${s.items ? typeName(s.items) : "unknown"}[]`;
  if (Array.isArray(s.type)) return s.type.join("|");
  return s.type ?? "any";
}

export interface SceneContext {
  scene: unknown;
  selection: string[];
  activeAnimation: string | null;
  time: number;
}

export function sceneContext(ed: Editor): SceneContext {
  return { scene: ed.execute("doc.inspect"), selection: [...ed.state.selection], activeAnimation: ed.doc.activeAnimation, time: ed.state.time };
}

export function userMessage(ed: Editor, prompt: string, scope?: readonly string[], contract?: string): string {
  const scoped = scope ? `${scopeLine(ed.doc, scope)}\n\n` : "";
  return `Current scene:\n${JSON.stringify(sceneContext(ed))}\n\n${scoped}Request: ${prompt}${contract ? `\n\n${contract}` : ""}`;
}

export function correctionMessage(error: string): string {
  return `The plan was rejected and the scene is unchanged.\nError: ${error}\nReply with a corrected full plan (all steps, not only the fix).`;
}

export function emptyPlanMessage(added: readonly { type: string; name?: string }[]): string {
  const listed = added.map((n) => `${n.type} ${JSON.stringify(n.name ?? "")}`).join(", ") || "nothing";
  return `An earlier plan for this request drew nothing (it added only ${listed}), so it was rolled back and the scene above is unchanged.\nReply with one complete plan that draws every part of the request, each with geometry and a visible fill or stroke.`;
}
