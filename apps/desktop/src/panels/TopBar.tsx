import { BOIL_MAX, docStyle, SEED_MAX, type AnimaDocument } from "@raveanima/core";
import { editor, getUi, run, setUi, useStore, type Tool } from "../store";
import { Icon, type IconName } from "../icons";
import { openDocument, saveDocument, newDocument, pickAndImport } from "../platform";

const TOOLS: { id: Tool; icon: IconName; label: string; key: string }[] = [
  { id: "select", icon: "cursor", label: "Select", key: "V" },
  { id: "rect", icon: "rect", label: "Rectangle", key: "R" },
  { id: "ellipse", icon: "ellipse", label: "Ellipse", key: "O" },
  { id: "polygon", icon: "polygon", label: "Polygon", key: "U" },
  { id: "star", icon: "star", label: "Star", key: "S" },
  { id: "pen", icon: "pen", label: "Pen", key: "P" },
  { id: "text", icon: "text", label: "Text", key: "T" },
];

export function TopBar() {
  useStore();
  const ui = getUi();
  const h = editor.history();
  const name = ui.filePath ? ui.filePath.replace(/^.*[\\/]/, "") : `${editor.doc.name}.anima`;
  const setMode = (mode: "design" | "animate") => {
    if (mode === "animate" && !editor.doc.activeAnimation) run("anim.new", { name: "Animation 1", duration: 2 });
    setUi({ mode, playing: mode === "design" ? false : ui.playing });
  };
  return (
    <header className="top">
      <div className="brand">
        <b>
          RaveAnima<i>.</i>
        </b>
        <span className={editor.dirty ? "dirty" : ""} title={ui.filePath ?? ""}>
          {name}
        </span>
      </div>
      <div className="seg" role="toolbar">
        {TOOLS.map((t) => (
          <button key={t.id} className={ui.tool === t.id ? "on" : ""} title={`${t.label} (${t.key})`} onClick={() => setUi({ tool: t.id })}>
            <Icon name={t.icon} />
          </button>
        ))}
      </div>
      <div className="seg mode">
        <button className={ui.mode === "design" ? "on" : ""} onClick={() => setMode("design")} title="Design mode (Tab)">
          Design
        </button>
        <button className={ui.mode === "animate" ? "on anim" : ""} onClick={() => setMode("animate")} title="Animate mode (Tab)">
          Animate
        </button>
      </div>
      <StyleControl />
      <div className="spacer" />
      <div className={`agent ${ui.agent.busy ? "busy" : ui.agent.connected ? "on" : ""}`} title="AI agents drive this window through the local bridge (raveanima mcp --live)">
        <span className="dot" />
        {ui.agent.last ? (
          <>
            Agent <em>{ui.agent.last}</em>
          </>
        ) : ui.agent.connected ? (
          "Agent bridge ready"
        ) : (
          "Agent bridge off"
        )}
      </div>
      <button className="pill ghost" title="Undo (Ctrl+Z)" disabled={!h.undo.length} onClick={() => run("history.undo")}>
        <Icon name="undo" />
      </button>
      <button className="pill ghost" title="Redo (Ctrl+Shift+Z)" disabled={!h.redo.length} onClick={() => run("history.redo")}>
        <Icon name="redo" />
      </button>
      <button className="pill ghost" title="New (Ctrl+N)" onClick={newDocument}>
        <Icon name="docPlus" />
      </button>
      <button className="pill ghost" title="Open (Ctrl+O)" onClick={openDocument}>
        <Icon name="folder" />
      </button>
      <button className="pill ghost" title="Import SVG or image (Ctrl+I), or drop files on the canvas" onClick={pickAndImport}>
        <Icon name="photo" />
      </button>
      <button className="pill" title="Save (Ctrl+S)" onClick={() => saveDocument()}>
        Save
      </button>
      <button className="pill ink" title="Export (Ctrl+E)" onClick={() => setUi({ exportOpen: true })}>
        <Icon name="download" /> Export
      </button>
      <button className="pill ghost" title="About" onClick={() => setUi({ aboutOpen: true })}>
        <Icon name="info" />
      </button>
    </header>
  );
}

const CADENCE_LABELS = { 1: "Smooth", 2: "On twos", 3: "On threes" } as const;
export const TONE_LABELS = { color: "Colour", mono: "Mono", ink: "Ink" } as const;
const BOIL_PRESETS: [number, string][] = [
  [0, "No boil"],
  [0.002, "Light boil"],
  [0.004, "Strong boil"],
];

// Presets are fractions of the artboard's short side, in the drawing units style.set stores, to 0.1.
function boils(doc: AnimaDocument, current: number): [number, string][] {
  const side = Math.min(doc.width, doc.height);
  const presets = BOIL_PRESETS.map(([f, label]): [number, string] => [f && Math.min(BOIL_MAX, Math.max(0.1, Math.round(f * side * 10) / 10)), label]);
  const match = presets.find(([v]) => Math.abs(v - current) < 0.05);
  return match ? presets.map(([v, label]) => [v === match[0] ? current : v, label]) : [...presets, [current, `Boil ${current}`]];
}

function StyleControl() {
  const style = docStyle(editor.doc);
  return (
    <div className="style-ctl">
      <select className="sel" title="Drawing cadence: how many frames each drawing holds" value={style.cadence} onChange={(e) => run("style.set", { cadence: Number(e.target.value) })}>
        {Object.entries(CADENCE_LABELS).map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
      <select className="sel" title="Tone: colour, greyscale or black-and-white ink" value={style.tone} onChange={(e) => run("style.set", { tone: e.target.value })}>
        {Object.entries(TONE_LABELS).map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
      <select className="sel" title="Line boil: outlines redrawn with a small wobble that changes every drawing" value={style.boil} onChange={(e) => run("style.set", Number(e.target.value) ? { boil: Number(e.target.value) } : { boil: 0, seed: 0 })}>
        {boils(editor.doc, style.boil).map(([v, label]) => (
          <option key={label} value={v}>
            {label}
          </option>
        ))}
      </select>
      {style.boil > 0 && (
        <button className="pill ghost" title="New boil: draw the wobble from another seed" onClick={() => run("style.set", { seed: (style.seed + 1) % (SEED_MAX + 1) })}>
          <Icon name="refresh" />
        </button>
      )}
    </div>
  );
}
