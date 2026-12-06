import type { Editor } from "@raveanima/core";

// Non-mutating commands emit only when selection or playhead change; these replace the document without one.
const REPLACES_DOC = new Set(["history.undo", "history.redo", "doc.load", "batch", "history.restore"]);

export function changesDoc(ed: Editor, command: string): boolean {
  if (REPLACES_DOC.has(command)) return true;
  try {
    return ed.command(command).mutates;
  } catch {
    return true;
  }
}

/** Calls `onStale` once if the document changes while armed (UI, shortcut, undo or bridge). */
export function sceneGuard(ed: Editor, onStale: () => void) {
  let armed = false;
  let stale = false;
  const unsubscribe = ed.subscribe(({ command }) => {
    if (!armed || stale || !changesDoc(ed, command)) return;
    stale = true;
    onStale();
  });
  return {
    arm: () => void (armed = true),
    disarm: () => void (armed = false),
    isStale: () => stale,
    dispose: unsubscribe,
  };
}
