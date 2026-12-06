// EXPERIMENTAL, throwaway: not an exporter. Stacks exportSvg of every frame in one SVG and shows each with a discrete
// SMIL `display` animation, to measure what a fully baked animated SVG costs and whether browsers play it faithfully.
import { exportSvg, getAnimation, type AnimaDocument } from "@raveanima/core";
import { frameCount } from "./scenes.js";

const f6 = (v: number) => +v.toFixed(6);

export interface Flipbook {
  svg: string;
  drawings: number;
}

export function flipbookSvg(doc: AnimaDocument): Flipbook {
  const n = frameCount(doc);
  const anim = doc.animations.length ? getAnimation(doc, doc.activeAnimation) : null;
  const dur = n / doc.fps;
  const loop = anim !== null && anim.loop !== "none";
  const spans: { body: string; from: number; to: number }[] = [];
  for (let f = 0; f < n; f++) {
    const svg = exportSvg(doc, f / doc.fps);
    const body = svg.slice(svg.indexOf(">") + 1, -"</svg>".length);
    const last = spans[spans.length - 1];
    if (last && last.body === body) last.to = f + 1;
    else spans.push({ body, from: f, to: f + 1 });
  }
  const groups = spans.map((s, i) => {
    const body = s.body.replace(/id="/g, `id="d${i}-`).replace(/url\(#/g, `url(#d${i}-`);
    const a = f6(s.from / n);
    const b = f6(s.to / n);
    const end = i === spans.length - 1;
    const [values, keyTimes] =
      i === 0 && end ? ["inline", "0"] : i === 0 ? ["inline;none", `0;${b}`] : end ? ["none;inline", `0;${a}`] : ["none;inline;none", `0;${a};${b}`];
    const timing = loop ? `repeatCount="indefinite"` : `fill="freeze"`;
    return `<g display="${i === 0 ? "inline" : "none"}"><animate attributeName="display" calcMode="discrete" dur="${f6(dur)}s" values="${values}" keyTimes="${keyTimes}" ${timing}/>${body}</g>`;
  });
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}">${groups.join("")}</svg>`,
    drawings: spans.length,
  };
}
