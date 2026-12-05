import { clone, createDocument, createEditor, type Editor } from "@raveanima/core";

export const newEditor = (): Editor => createEditor(createDocument({ name: "t", width: 400, height: 300, background: "#fff", fps: 30 }));

export const snapshot = (ed: Editor) => ({ doc: clone(ed.doc), selection: [...ed.state.selection], undo: ed.history().undo });

export const rect = (name: string, x = 200, y = 150) => ({ command: "node.add", ref: "", params: { type: "rect", props: { name, width: 20, height: 20, transform: { x, y } } } });
