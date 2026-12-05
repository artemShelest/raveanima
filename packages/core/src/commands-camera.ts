import { z } from "zod";
import { evaluate } from "./animation.js";
import { getNode, insertNode, makeNode } from "./doc.js";
import { defineCommand, type CommandDef } from "./editor.js";
import { IDENTITY, keepWorld, worldMatrix } from "./geometry.js";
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
// They keep where they show at `time`, through the camera's pose then.
function moveIntoCamera(doc: AnimaDocument, cam: GroupNode, time: number): string[] {
  const at = doc.root.indexOf(cam.id);
  const below = doc.root.slice(0, at);
  const above = doc.root.slice(at + 1);
  const camWorld = worldMatrix(evaluate(doc, time), cam.id);
  const exact = camWorld.every((v, i) => v === IDENTITY[i]);
  const move = (id: string, index: number) => {
    const node = getNode(doc, id);
    const world = worldMatrix(doc, id);
    doc.root.splice(doc.root.indexOf(id), 1);
    insertNode(doc, node, cam.id, index);
    if (!exact) keepWorld(doc, node, world, camWorld);
  };
  below.forEach((id, i) => move(id, i));
  above.forEach((id) => move(id, cam.children.length));
  return [...below, ...above];
}

export const cameraCommands: CommandDef[] = [
  defineCommand({
    id: "camera.setup",
    title: "Set up camera",
    description:
      `Put the whole scene in the camera: a top-level group named "${CAMERA_NAME}" (doc.inspect "camera" gives its id) whose local coords are artboard coords and whose pivot starts at the artboard centre. Pan and zoom animate its transform.x/y and scaleX/scaleY. ` +
      "Creates it around every top-level node; when it exists, moves top-level nodes added since into it, where they show at the playhead, and keeps its pivot and tracks. Safe to repeat. Returns {id, moved}.",
    params: z.object({}),
    mutates: true,
    run: ({ doc, editor }) => {
      const cam = cameraGroup(doc) ?? createCamera(doc);
      return { id: cam.id, moved: moveIntoCamera(doc, cam, editor.state.time) };
    },
  }),
];
