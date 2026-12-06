import type { Editor } from "@raveanima/core";

/** Calls `onStale` once if the document changes while armed (UI, shortcut, undo or bridge). */
export function sceneGuard(ed: Editor, onStale: () => void) {
  let sent: string | null = null;
  let stale = false;
  const check = () => {
    if (stale || sent === null || JSON.stringify(ed.doc) === sent) return;
    stale = true;
    onStale();
  };
  const unsubscribe = ed.subscribe(check);
  return {
    arm: () => void (sent = JSON.stringify(ed.doc)),
    disarm: () => {
      check();
      sent = null;
    },
    isStale: () => stale,
    dispose: unsubscribe,
  };
}
