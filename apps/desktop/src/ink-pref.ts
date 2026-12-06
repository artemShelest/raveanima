import { DEFAULT_ACCENT, INK_MODES, INK_STYLES, inkPalette, roleSwatches, type Color, type Editor, type InkMode, type InkStyle, type PaintIssue } from "@raveanima/core";

export interface InkPref {
  style: InkStyle;
  accent: Color;
}

export const AUTO: InkPref = { style: "auto", accent: DEFAULT_ACCENT };

export const INK_STYLE_LABELS: Record<InkStyle, string> = {
  auto: "Style: auto",
  strokes: "Strokes only",
  "strokes-accent": "Strokes + accent",
  "strokes-shades": "Strokes + shades",
  "strokes-shades-accent": "Strokes + shades + accent",
};

export const INK_PREF_KEY = "anima.inkStyle:";

export const usesAccent = (style: InkStyle) => style !== "auto" && INK_MODES[style].accent;

// The form a colour input reads and writes.
const HEX6 = /^#[0-9a-f]{6}$/i;

export function parseInkPref(raw: string | null): InkPref | null {
  if (raw === null) return null;
  try {
    const v: unknown = JSON.parse(raw);
    const p = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof InkPref, unknown>>;
    const style = INK_STYLES.find((s) => s === p.style);
    return style ? { style, accent: typeof p.accent === "string" && HEX6.test(p.accent) ? p.accent : DEFAULT_ACCENT } : AUTO;
  } catch {
    return AUTO;
  }
}

/** The accent's error from inkPalette, for the accent modes only. */
export function accentError(pref: InkPref): string | null {
  if (!usesAccent(pref.style)) return null;
  try {
    inkPalette(pref.accent);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

type PrefStorage = Pick<Storage, "getItem" | "setItem">;

// Saved projects keep their preference under their path; an unsaved document holds it for the session and passes it
// to the path it is first saved under. A new or loaded document starts at Auto until its path says otherwise.
export function inkPrefs(ed: Editor, storage: () => PrefStorage | null) {
  let current: { path: string | null; pref: InkPref } = { path: null, pref: AUTO };
  ed.subscribe(({ command }) => {
    if (command === "doc.new" || command === "doc.load") current = { path: null, pref: AUTO };
  });
  const read = (path: string) => {
    try {
      return parseInkPref(storage()?.getItem(INK_PREF_KEY + path) ?? null);
    } catch {
      return null;
    }
  };
  const write = (path: string, pref: InkPref) => {
    try {
      storage()?.setItem(INK_PREF_KEY + path, JSON.stringify(pref));
    } catch {
      /* storage may be unavailable */
    }
  };
  return {
    get(path: string | null): InkPref {
      if (path === current.path) return current.pref;
      const stored = path === null ? null : read(path);
      current = { path, pref: stored ?? current.pref };
      if (path !== null && !stored) write(path, current.pref);
      return current.pref;
    },
    set(path: string | null, pref: InkPref): void {
      current = { path, pref };
      if (path !== null) write(path, pref);
    },
  };
}

function allowed(i: PaintIssue, mode: InkMode, accent: Color): string {
  if (i.role === "effect" || i.role === "image") return "not allowed";
  if (i.role === "opacity") return "allowed 1";
  const swatches = roleSwatches(mode, i.role, inkPalette(usesAccent(mode) ? accent : undefined));
  const options = i.role === "fill" || i.role === "stroke" ? [...swatches, "none"] : swatches;
  return `allowed ${options.length > 1 ? `${options.slice(0, -1).join(", ")} or ${options.at(-1)}` : options[0]}`;
}

export function paintIssueLines(issues: PaintIssue[], mode: InkMode, accent: Color, max = 4): string[] {
  const role = (i: PaintIssue) => (i.role === "fill" || i.role === "stroke" || i.role === "text" || i.role === "background" ? `${i.role} ` : "");
  const toned = (i: PaintIssue) => (i.at.includes("rendered in tone") ? " as the tone draws it" : "");
  const lines = issues.slice(0, max).map((i) => `${i.name}: ${role(i)}${i.paint}${toned(i)}; ${allowed(i, mode, accent)}`);
  return issues.length > max ? [...lines, `and ${issues.length - max} more`] : lines;
}
