import { apply, localMatrix, type AnimaDocument, type AnimaNode, type ImageNode } from "@raveanima/core";
import { base64Payload } from "./usvg-input.js";

export interface NodeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VectorizeTarget {
  image: ImageNode;
  name: string;
  /** In the parent's space, where the vector group goes. */
  box: NodeBox;
}

export const vectorName = (layer: string) => layer.replace(/\.(png|jpe?g|webp)$/i, "").replace(/ reference$/, "") || "Vector";

function ancestors(doc: AnimaDocument, id: string): AnimaNode[] {
  const out: AnimaNode[] = [];
  for (let n: AnimaNode | undefined = doc.nodes[id]; n; n = n.parent ? doc.nodes[n.parent] : undefined) out.push(n);
  return out;
}

export function vectorizeTarget(doc: AnimaDocument, id: string, name?: string): VectorizeTarget {
  const image = doc.nodes[id];
  if (!image) throw new Error(`No node "${id}".`);
  if (image.type !== "image") throw new Error(`"${image.name}" is a ${image.type}; vectorize needs an image layer.`);
  const locked = ancestors(doc, id).find((n) => n.locked);
  if (locked) throw new Error(`"${locked.name}" is locked; unlock it to vectorize "${image.name}".`);
  if (doc.animations.some((a) => a.tracks.some((t) => t.nodeId === id))) {
    throw new Error(`"${image.name}" is animated; the vector group would not follow its tracks. Remove its tracks first (track.delete), then vectorize.`);
  }
  if (!(image.width > 0 && image.height > 0)) throw new Error(`"${image.name}" is ${image.width} x ${image.height}; give it a size first.`);
  const { rotation, scaleX, scaleY } = image.transform;
  if (scaleX === 0 || scaleY === 0) throw new Error(`"${image.name}" has a zero scale; give it a visible size first.`);
  if (rotation % 360 !== 0 || scaleX < 0 || scaleY < 0) throw new Error(`"${image.name}" is rotated or flipped; reset its rotation and keep its scales positive.`);
  base64Payload(image.src);
  const m = localMatrix(image.transform);
  const a = apply(m, -image.width / 2, -image.height / 2);
  const b = apply(m, image.width / 2, image.height / 2);
  return { image, name: name ?? vectorName(image.name), box: { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y } };
}

export function vectorizeNodeSteps(doc: AnimaDocument, id: string, svg: string, name?: string): { target: VectorizeTarget; steps: { command: string; params: object }[] } {
  const target = vectorizeTarget(doc, id, name);
  const { image, box } = target;
  const siblings = image.parent ? (doc.nodes[image.parent] as { children: string[] }).children : doc.root;
  return {
    target,
    steps: [
      { command: "node.update", params: { id, props: { visible: false, name: `${target.name} reference` } } },
      {
        command: "import.svg",
        params: { svg, name: target.name, parent: image.parent, index: siblings.indexOf(id) + 1, ...box, style: { opacity: image.opacity, blur: image.blur, shadow: image.shadow } },
      },
    ],
  };
}
