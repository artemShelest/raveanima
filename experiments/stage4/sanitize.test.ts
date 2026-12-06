import { describe, expect, it } from "vitest";
import { cropViewBox, type Prep, type ViewBox } from "./sanitize.js";

const padded2048 = (width: number, height: number, fitted: [number, number], padX: number, padY: number): Prep => ({
  source: { width, height },
  processed: { width: 2048, height: 2048 },
  fitted: { width: fitted[0], height: fitted[1] },
  padX,
  padY,
  alphaFlatten: null,
});

describe("cropViewBox", () => {
  it.each<[string, Prep, ViewBox]>([
    ["landscape", padded2048(1024, 683, [2048, 1366], 0, 341), [0, 170.5, 1024, 683]],
    ["portrait", padded2048(600, 1000, [1229, 2048], 410, 0), [205, 0, 614.5, 1024]],
  ])("crops a %s source out of Unlimited-SVG's half-scale 1024 viewBox", (_, prep, expected) => {
    cropViewBox([0, 0, 1024, 1024], prep).forEach((v, i) => expect(v).toBeCloseTo(expected[i]!, 6));
  });
});
