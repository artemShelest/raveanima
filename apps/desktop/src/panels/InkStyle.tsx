import { useEffect, useState } from "react";
import { docStyle, INK_STYLES, type Color, type InkMode, type InkStyle, type PaintIssue } from "@raveanima/core";
import { editor, getUi, refresh, run } from "../store";
import { accentError, INK_STYLE_LABELS, inkPrefs, paintIssueLines, usesAccent, type InkPref } from "../ink-pref";
import { changesDoc } from "../sceneGuard";
import { TONE_LABELS } from "./TopBar";

const store = inkPrefs(editor, () => localStorage);

export function useInkPref(): [InkPref, (p: InkPref) => void] {
  const path = getUi().filePath;
  return [
    store.get(path),
    (p) => {
      store.set(path, p);
      refresh();
    },
  ];
}

export const toneBlocks = (pref: InkPref) => pref.style !== "auto" && docStyle(editor.doc).tone !== "color";

interface Checked {
  mode: InkMode;
  accent: Color;
  issues: PaintIssue[];
  frames: number;
}

export function InkStyleSection({ pref, onChange, disabled }: { pref: InkPref; onChange: (p: InkPref) => void; disabled: boolean }) {
  const [checked, setChecked] = useState<Checked | null>(null);
  useEffect(
    () =>
      editor.subscribe(({ command }) => {
        if (changesDoc(editor, command)) setChecked(null);
      }),
    [],
  );

  const mode = pref.style === "auto" ? null : pref.style;
  const error = accentError(pref);
  const tone = docStyle(editor.doc).tone;
  const shown = checked && checked.mode === mode && checked.accent === pref.accent ? checked : null;

  const check = () => {
    if (!mode) return;
    const r = run<{ issues: PaintIssue[]; frames: number }>("style.checkPaints", { mode, ...(usesAccent(mode) ? { accent: pref.accent } : {}) });
    if (r) setChecked({ mode, accent: pref.accent, issues: r.issues, frames: r.frames });
  };

  return (
    <>
      <div className="row">
        <select className="sel" title="Ink drawing style: the paints a prompt may use" value={pref.style} disabled={disabled} onChange={(e) => onChange({ ...pref, style: e.target.value as InkStyle })}>
          {INK_STYLES.map((s) => (
            <option key={s} value={s}>
              {INK_STYLE_LABELS[s]}
            </option>
          ))}
        </select>
        {usesAccent(pref.style) && (
          <div className="swatch" title={`Accent ${pref.accent}`}>
            <i style={{ background: pref.accent }} />
            <input type="color" aria-label="Accent colour" value={pref.accent} disabled={disabled} onChange={(e) => onChange({ ...pref, accent: e.target.value })} />
          </div>
        )}
        {mode && (
          <button className="pill ghost" title="Check the scene's paints against this style; changes nothing" disabled={!!error} onClick={check}>
            Check
          </button>
        )}
      </div>
      {error && <p className="prompt-msg err">{error}</p>}
      {mode && tone !== "color" && (
        <div className="row">
          <span className="prompt-msg warn" style={{ flex: 1 }}>
            {TONE_LABELS[tone]} tone repaints every colour; ink styles need Colour.
          </span>
          <button className="pill" title="One undo step" onClick={() => run("style.set", { tone: "color" })}>
            Set tone to colour
          </button>
        </div>
      )}
      {shown &&
        (shown.issues.length ? (
          <p className="prompt-msg warn list">{[`${shown.issues.length} paint${shown.issues.length > 1 ? "s" : ""} off this style, left as drawn:`, ...paintIssueLines(shown.issues, shown.mode, shown.accent)].join("\n")}</p>
        ) : (
          <p className="prompt-msg">No paints off this style in {shown.frames} sampled frames.</p>
        ))}
    </>
  );
}
