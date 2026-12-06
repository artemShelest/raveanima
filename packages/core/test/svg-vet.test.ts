import { describe, expect, it } from "vitest";
import { vetSvg } from "../src/svg-vet.js";

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">${body}</svg>`;

describe("vetSvg", () => {
  it("accepts plain vector shapes, local references and counts them", () => {
    const r = vetSvg(
      `<?xml version="1.0"?><!-- traced -->` +
        svg(`<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs>
        <g transform="translate(10,10)"><path d="M0 0 L10 0 L10 10 Z" fill="url(#g)"/><rect width="5" height="5"/></g>
        <use href="#g"/><polygon points="0,0 5,0 5,5"/>`),
    );
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.stats).toMatchObject({ elements: 9, depth: 4, paths: 3, points: 10 });
  });

  it.each([
    ["oversize", svg(`<path d="M0 0"/>`), { maxBytes: 50 }, "size:"],
    ["doctype entity", `<!DOCTYPE svg [<!ENTITY x "y">]>${svg("&x;")}`, {}, "dtd:"],
    ["stylesheet PI", `<?xml-stylesheet href="http://x/a.css"?>${svg("")}`, {}, "external: <?xml-stylesheet"],
    ["truncated", `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L1`, {}, "xml: Unclosed element"],
    ["mismatched tags", svg(`<g><path d="M0 0 L1 1"></g></path>`), {}, "xml: Mismatched"],
    ["non-svg root", `<html><svg/></html>`, {}, "xml: expected one <svg> root"],
    ["text after root", `${svg("")} Here is your cat!`, {}, "xml: text outside"],
    ["script", svg(`<script>alert(1)</script>`), {}, "active: <script>"],
    ["foreignObject", svg(`<foreignObject><div/></foreignObject>`), {}, "active: <foreignObject>"],
    ["animation", svg(`<set attributeName="fill" to="red"/>`), {}, "active: <set>"],
    ["event handler", svg(`<rect id="r" onclick="x()" width="1" height="1"/>`), {}, 'active: <rect id="r"> has event handler onclick'],
    ["javascript href", svg(`<a href="javascript:alert(1)"><rect width="1" height="1"/></a>`), {}, "javascript: URL"],
    ["external href", svg(`<use xlink:href="http://x/s.svg#a"/>`), {}, "external: <use> (element 2) xlink:href"],
    ["external url()", svg(`<rect fill="url(http://x/p.svg#g)" width="1" height="1"/>`), {}, "external: <rect> (element 2) fill url("],
    ["css @import", svg(`<style>@import "http://x/a.css";</style>`), {}, "uses CSS @import"],
    ["raster image", svg(`<image href="data:image/png;base64,AAAA" width="1" height="1"/>`), {}, "raster: <image>"],
    ["NaN coordinate", svg(`<circle cx="NaN" cy="1" r="1"/>`), {}, "number: <circle> (element 2) cx contains a non-finite"],
    ["huge coordinate", svg(`<path d="M0 0 L1e9 0"/>`), {}, "number: <path> (element 2) d value 1e9"],
    ["malformed path", svg(`<path d="M0 0 L5"/>`), {}, "path: <path> (element 2): Malformed"],
    ["too many elements", svg(`<g/><g/><g/>`), { maxElements: 3 }, "elements: 4 exceeds 3"],
    ["too deep", svg(`<g><g><g/></g></g>`), { maxDepth: 3 }, "depth: nesting 4 exceeds 3"],
    ["too many paths", svg(`<path d="M0 0 L1 1"/><path d="M0 0 L1 1"/>`), { maxPaths: 1 }, "paths: 2 exceeds 1"],
    ["too many points", svg(`<path d="M0 0 L1 1 L2 2"/>`), { maxPoints: 2 }, "points: 3 exceeds 2"],
    ["entity expansion bomb", `<!DOCTYPE svg [<!ENTITY a "${"A".repeat(200_000)}">]>${svg("&a;".repeat(3000))}`, {}, "dtd:"],
    ["unmatched closing tags", `<svg>${"<g>".repeat(150_000)}${"</x>".repeat(150_000)}`, {}, "xml: Unexpected closing tag </x>"],
    ["<use> fan-out", svg(`<g id="g0"><path d="M0 0 L1 1"/></g>${[1, 2, 3, 4, 5].map((i) => `<g id="g${i}">${`<use href="#g${i - 1}"/>`.repeat(10)}</g>`).join("")}`), {}, "elements: <use> expands"],
    ["css escape", svg(`<rect style="fill:\\75 rl(http://x/p.svg)" width="1" height="1"/>`), {}, "css: <rect> (element 2) style contains a backslash"],
    ["unclosed url()", svg(`<rect fill="url(http://x/a" width="1" height="1"/>`), {}, "external: <rect> (element 2) fill url(http://x/a is not"],
    ["accumulated relative coords", svg(`<path d="M0 0${" l1000 0".repeat(1001)}"/>`), {}, "number: <path> (element 2) d reaches a point outside"],
  ])("rejects %s", (_name, src, limits, error) => {
    const r = vetSvg(src, limits);
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toContain(error);
  });
});
