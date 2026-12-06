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
    expect(r.stats).toMatchObject({ elements: 11, depth: 4, paths: 3, points: 10 });
  });

  it.each([
    ["oversize", svg(`<path d="M0 0"/>`), { maxBytes: 50 }, "size:"],
    ["doctype entity", `<!DOCTYPE svg [<!ENTITY x "y">]>${svg("&x;")}`, {}, "dtd:"],
    ["stylesheet PI", `<?xml-stylesheet href="http://x/a.css"?>${svg("")}`, {}, "external: <?xml-stylesheet"],
    ["truncated", `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L1`, {}, "xml: Unclosed element"],
    ["truncated end tag", svg(`<path d="M0 0 L1 1"/>`).slice(0, -1), {}, "xml: Unterminated closing tag"],
    ["unterminated comment", `${svg(`<path d="M0 0 L1 1"/>`)}<!-- trunc`, {}, "xml: Unterminated comment"],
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
    ["nested svg", svg(`<svg x="1"><path d="M0 0 L1 1"/></svg>`), {}, "unsupported: <svg> (element 2)"],
    ["pattern", svg(`<pattern id="p"><path d="M0 0 L1 1"/></pattern>`), {}, 'unsupported: <pattern id="p">'],
    ["marker", svg(`<marker id="m"><path d="M0 0 L1 1"/></marker>`), {}, 'unsupported: <marker id="m">'],
    ["raster image", svg(`<image href="data:image/png;base64,AAAA" width="1" height="1"/>`), {}, "raster: <image>"],
    ["NaN coordinate", svg(`<circle cx="NaN" cy="1" r="1"/>`), {}, "number: <circle> (element 2) cx contains a non-finite"],
    ["huge coordinate", svg(`<path d="M0 0 L1e9 0"/>`), {}, "number: <path> (element 2) d value 1e9"],
    ["malformed path", svg(`<path d="M0 0 L5"/>`), {}, "path: <path> (element 2): Malformed"],
    ["too many elements", svg(`<g/><g/><g/>`), { maxElements: 3 }, "elements: more than 3"],
    ["too deep", svg(`<g><g><g/></g></g>`), { maxDepth: 3 }, "depth: nesting deeper than 3"],
    ["too many paths", svg(`<path d="M0 0 L1 1"/><path d="M0 0 L1 1"/>`), { maxPaths: 1 }, "paths: more than 1"],
    ["too many points", svg(`<path d="M0 0 L1 1 L2 2"/>`), { maxPoints: 2 }, "points: more than 2"],
    ["entity expansion bomb", `<!DOCTYPE svg [<!ENTITY a "${"A".repeat(200_000)}">]>${svg("&a;".repeat(3000))}`, {}, "dtd:"],
    ["unmatched closing tags", `<svg>${"<g>".repeat(150_000)}${"</x>".repeat(150_000)}`, {}, "xml: Unexpected closing tag </x>"],
    ["<use> fan-out", svg(`<g id="g0"><path d="M0 0 L1 1"/></g>${[1, 2, 3, 4, 5].map((i) => `<g id="g${i}">${`<use href="#g${i - 1}"/>`.repeat(10)}</g>`).join("")}`), {}, "elements: more than 10000"],
    ["css escape", svg(`<rect style="fill:\\75 rl(http://x/p.svg)" width="1" height="1"/>`), {}, "css: <rect> (element 2) style contains a backslash"],
    ["unclosed url()", svg(`<rect fill="url(http://x/a" width="1" height="1"/>`), {}, "external: <rect> (element 2) fill url(http://x/a is not"],
    ["points through <use>", svg(`<path id="p" d="M0 0${" L1 1".repeat(100)}"/>${`<use href="#p"/>`.repeat(10)}`), { maxPoints: 500 }, "points: more than 500"],
    ["scale through <use>", svg(`<path id="u0" d="M0 0 L100 100"/>${[1, 2, 3, 4, 5].map((i) => `<g id="u${i}"><use href="#u${i - 1}" transform="scale(100)"/></g>`).join("")}`), {}, "accumulated transform exceeds"],
    ["length units", svg(`<rect width="1000000in" height="1"/>`), {}, "number: <rect> (element 2) reaches a point outside"],
    ["Bézier handles", svg(`<path transform="scale(1000)" d="M0 0 C1000000 0 1000000 0 1 0"/>`), {}, "number: <path> (element 2) reaches a point outside"],
    ["sheared rect", svg(`<rect x="600000" y="600000" width="600000" height="300000" transform="matrix(2 0 -2 1 0 0)"/>`), {}, "number: <rect> (element 2) reaches a point outside"],
    ["ellipse with one radius", svg(`<ellipse ry="1000" transform="scale(10000 1)"/>`), {}, "number: <ellipse> (element 2) reaches a point outside"],
    ["percentages per axis", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 10"><line x1="100%" y1="100%" x2="50%" y2="50%" transform="matrix(20000 0 -20000 1 0 0)"/></svg>`, {}, "number: <line> (element 2) reaches a point outside"],
    ["imported stroke width through a transform", svg(`<g transform="scale(1000)"><path d="M0 0 L1 1" stroke="black" stroke-width="10000"/></g>`), {}, 'number: imported "path"'],
    ["viewport scale", `<svg xmlns="http://www.w3.org/2000/svg" width="1000000" height="1000000" viewBox="0 0 0.000001 0.000001"><rect width="1" height="1"/></svg>`, {}, 'number: imported "rect"'],
    ["chained url() fallbacks", svg(`<rect fill="${"url(#x) ".repeat(3)}" width="1" height="1"/>`), {}, "css: <rect> (element 2) fill chains url() fallbacks"],
    ["too many CSS selectors", svg(`<style>a b{fill:red} c{fill:red}</style>`), { maxCssSelectors: 2 }, "css: 3 compound selectors exceed 2"],
    ["nested CSS blocks", svg(`<style>${"@media a{".repeat(5)}rect{fill:red}</style>`), {}, "css: <style> (element 2): CSS blocks nested"],
    ["CSS nesting hidden in an @charset string", svg(`<style>@charset "${"}".repeat(50)}";${"@media a{".repeat(50)}</style>`), {}, "css: <style> (element 2): CSS blocks nested"],
    ["balanced CSS nesting", svg(`<style>${"@media a{".repeat(6)}rect{fill:red}${"}".repeat(6)}</style>`), {}, "css: <style> (element 2): CSS blocks nested"],
    ["comment-separated url() fallbacks", svg(`<style>rect{fill:url(#x)/**/url(#x)/**/red}</style>`), {}, "css: <style> (element 2) chains url() fallbacks"],
    ["repeated classes in a compound selector", svg(`<style>${".a".repeat(33)}{fill:red}</style><rect class="a" width="1" height="1"/>`), {}, "css: a compound selector has more than 32"],
    ["long digit run", svg(`<linearGradient id="g"><stop offset="${"0".repeat(40_000)}x"/></linearGradient><rect width="1" height="1" fill="url(#g)"/>`), {}, "number: a run of more than 64 digits"],
    ["long attribute", svg(`<g color="rgb(${" ".repeat(4096)}255,0,0)" fill="currentColor"><rect width="1" height="1"/></g>`), {}, "size: <g> (element 2) color is longer than 4096 characters"],
    ["long CSS declaration value", svg(`<style>rect{fill:${"x".repeat(4097)}}</style><rect width="1" height="1"/>`), {}, "size: a CSS declaration value is longer than 4096 characters"],
    ["long style declaration value", svg(`<rect style="fill:${"x".repeat(4097)}" width="1" height="1"/>`), {}, "size: <rect> (element 2) style has a declaration value longer than 4096 characters"],
    ["import work", svg(`<style>${"rect{fill:red;stroke:blue}".repeat(20)}</style>${'<rect width="1" height="1"/>'.repeat(50)}`), { maxImportWork: 1000 }, "work: SVG import exceeded 1000"],
    ["too many transform operations", svg(`<rect transform="${"translate(0) ".repeat(65)}" width="1" height="1"/>`), {}, "transform: <rect> (element 2) transform has more than 64 operations"],
    ["CSS nesting hidden by comment braces", svg(`<style>/*${"}".repeat(3000)}*/${"@media a{".repeat(3000)}</style>`), {}, "css: <style> (element 2): CSS blocks nested"],
    ["too many gradient stops", svg(`<linearGradient id="g"><stop/><stop/></linearGradient>`), { maxGradientStops: 1 }, 'elements: <linearGradient id="g"> has more than 1 stops'],
    ["expanded attribute bytes", svg(`<path id="p" d="M0 0 L1 1"/><use href="#p"/><use href="#p"/>`), { maxExpandedBytes: 130 }, "size: more than 130 attribute bytes"],
    ["accumulated relative coords", svg(`<path d="M0 0${" l1000 0".repeat(1001)}"/>`), {}, "number: <path> (element 2) reaches a point outside"],
  ])("rejects %s", (_name, src, limits, error) => {
    const r = vetSvg(src, limits);
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toContain(error);
  });
});
