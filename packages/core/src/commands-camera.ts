import { z } from "zod";
import { evaluate } from "./animation.js";
import { getNode, insertNode, makeNode } from "./doc.js";
import { defineCommand, type CommandDef } from "./editor.js";
import { IDENTITY, invert, keepWorld, multiply, worldMatrix } from "./geometry.js";
import type { AnimaDocument, GroupNode } from "./types.js";

export const CAMERA_NAME = "Camera";

export function cameraGroup(doc: AnimaDocument): GroupNode | undefined {
  const node = doc.camera ? doc.nodes[doc.camera] : undefined;
  return node?.type === "group" && node.parent === null ? node : undefined;
}

function createCamera(doc: AnimaDocument): GroupNode {
  const cx = doc.width / 2;
  const cy = doc.height / 2;
  const cam = makeNode(doc, "group", { name: CAMERA_NAME, transform: { x: cx, y: cy, originX: cx, originY: cy } }) as GroupNode;
  insertNode(doc, cam, null);
  doc.camera = cam.id;
  return cam;
}

// Nodes below the camera go under its children and nodes above it over them, so the stacking on screen holds.
// They keep where they show at `time`, through the camera's pose then. A node with its own transform tracks cannot
// keep its place under a moved camera (the tracks would be read in camera coords), so that case is refused.
function moveIntoCamera(doc: AnimaDocument, cam: GroupNode, time: number): string[] {
  const at = doc.root.indexOf(cam.id);
  const below = doc.root.slice(0, at);
  const above = doc.root.slice(at + 1);
  if (!below.length && !above.length) return [];
  const camWorld = worldMatrix(evaluate(doc, time), cam.id);
  const exact = camWorld.every((v, i) => v === IDENTITY[i]);
  if (!exact) refuseUnplaceable(doc, cam, [...below, ...above], camWorld);
  const move = (id: string, index: number) => {
    const node = getNode(doc, id);
    const world = worldMatrix(doc, id);
    doc.root.splice(doc.root.indexOf(id), 1);
    insertNode(doc, node, cam.id, index);
    if (!exact) {
      const [a, b, c, d] = multiply(invert(camWorld), world);
      if (Math.abs(a! * c! + b! * d!) > 1e-9 * Math.hypot(a!, b!) * Math.hypot(c!, d!))
        throw new Error(
          `camera.setup: ${id} "${node.name}" cannot keep its look inside the camera at the playhead (it would need a shear, e.g. a rotated node under unequal camera scaleX/scaleY): move the playhead to a time where the camera is at rest, or add it inside the camera (parent: ${cam.id}) instead`,
        );
      keepWorld(doc, node, world, camWorld);
    }
  };
  below.forEach((id, i) => move(id, i));
  above.forEach((id) => move(id, cam.children.length));
  return [...below, ...above];
}

function refuseUnplaceable(doc: AnimaDocument, cam: GroupNode, ids: string[], camWorld: number[]): void {
  if (Math.abs(camWorld[0]! * camWorld[3]! - camWorld[1]! * camWorld[2]!) < 1e-12)
    throw new Error(`camera.setup: camera ${cam.id} has zero scale at the playhead, so nodes cannot keep their place in it: move the playhead to a time where its scaleX and scaleY are not 0`);
  const animated = ids.filter((id) => doc.animations.some((a) => a.tracks.some((t) => t.nodeId === id && t.prop.startsWith("transform."))));
  if (animated.length)
    throw new Error(
      `camera.setup: ${animated.map((id) => `${id} "${doc.nodes[id]!.name}"`).join(", ")} ha${animated.length > 1 ? "ve" : "s"} transform tracks and the camera is moved or zoomed at the playhead, so they cannot keep their place: move the playhead to a time where the camera is at rest, or add them inside the camera (parent: ${cam.id}) instead`,
    );
}

export const cameraCommands: CommandDef[] = [
  defineCommand({
    id: "camera.setup",
    title: "Set up camera",
    description:
      `Put the whole scene in the camera: a top-level group named "${CAMERA_NAME}" (doc.inspect "camera" gives its id) whose local coords are artboard coords and whose pivot starts at the artboard centre. Pan and zoom animate its transform.x/y and scaleX/scaleY. ` +
      "Creates it around every top-level node; when it exists, moves top-level nodes added since into it, where they show at the playhead, and keeps its pivot and tracks; it refuses when the camera is moved or zoomed at the playhead and a node to move has transform tracks. Safe to repeat. Returns {id, moved}.",
    params: z.object({}),
    mutates: true,
    run: ({ doc, editor }) => {
      const cam = cameraGroup(doc) ?? createCamera(doc);
      return { id: cam.id, moved: moveIntoCamera(doc, cam, editor.state.time) };
    },
  }),
];
