import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { checkVectorRuntime, OllamaClient, USVG_DEFAULT_MODEL } from "@raveanima/agent";
import { ANIMA_VERSION, ATTRIBUTION, GUIDE, PRODUCT_NAME, createDocument, createEditor } from "@raveanima/core";
import { z } from "zod";
import { BridgeBackend, DEFAULT_BRIDGE_PORT, DEFAULT_TOKEN_FILE, LocalBackend } from "./backend.js";
import { exportTo, readDocument, writeDocument } from "./io.js";
import { runStdio } from "./mcp.js";
import { renderContactSheet } from "./render.js";
import { encodePng, vectorizeImage, vectorizeNode } from "./vectorize.js";

const HELP = `${PRODUCT_NAME} ${ANIMA_VERSION}: 2D vector design and animation, for humans and AI agents

Usage ("anima" is an alias of "raveanima"):
  raveanima new <file.anima> [--width 1080] [--height 1080] [--background #ffffff] [--fps 60]
  raveanima inspect <file.anima>
  raveanima run <file.anima> <command> [json-params]      run one command and save the file
  raveanima batch <file.anima> <steps.json | ->           run [{command, params}] as one step and save
  raveanima export <file.anima> <out> [--time s] [--scale n] [--fps n] [--loops n]
                                                          out: .json (Lottie) .lottie (dotLottie) .html (interactive) .svg .png .mp4 .webm .mov .gif .anima
  raveanima sheet <file.anima> <out.png> [--frames 8] [--keys]
                                                          contact sheet (--keys: sample around keyframes)
  raveanima vectorize <file.anima> <image> --ollama <url> [--model name] [--name text] [--width px] [--x px] [--y px]
                      [--dump-input out.png]
  raveanima vectorize <file.anima> --node <id> --ollama <url> [--model name] [--name text] [--dump-input out.png]
                                                          PNG/JPEG/WebP (file or embedded image node) to vector paths
                                                          via opt-in Unlimited-SVG, see docs/UNLIMITED_SVG.md
                                                          (--check: runtime self-test only)
  raveanima commands [--filter text] [--json]
  raveanima guide                                         primer for agents
  raveanima mcp [--live] [--port ${DEFAULT_BRIDGE_PORT}] [--token-file path] [--root dir]...
                [--vectorize-ollama url [--vectorize-model name]]
                                                          MCP server on stdio (headless, or --live to drive the open window)
  raveanima --version

${ATTRIBUTION}`;

function fail(msg: string): never {
  process.stderr.write(`raveanima: ${msg}\n`);
  process.exit(1);
}

function parseJson(s: string | undefined, what: string): unknown {
  if (s === undefined) return {};
  try {
    return JSON.parse(s);
  } catch {
    fail(`${what} is not valid JSON: ${s}`);
  }
}

function print(v: unknown) {
  process.stdout.write((typeof v === "string" ? v : JSON.stringify(v, null, 2)) + "\n");
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const { values: o, positionals: pos } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      version: { type: "boolean", short: "v" },
      help: { type: "boolean", short: "h" },
      width: { type: "string" },
      height: { type: "string" },
      background: { type: "string" },
      fps: { type: "string" },
      time: { type: "string" },
      scale: { type: "string" },
      loops: { type: "string" },
      frames: { type: "string" },
      filter: { type: "string" },
      json: { type: "boolean" },
      keys: { type: "boolean" },
      live: { type: "boolean" },
      port: { type: "string" },
      "token-file": { type: "string" },
      root: { type: "string", multiple: true },
      ollama: { type: "string" },
      model: { type: "string" },
      check: { type: "boolean" },
      "dump-input": { type: "string" },
      node: { type: "string" },
      name: { type: "string" },
      x: { type: "string" },
      y: { type: "string" },
      "vectorize-ollama": { type: "string" },
      "vectorize-model": { type: "string" },
    },
  });
  const num = (v: string | undefined) => (v === undefined ? undefined : Number(v));
  const [cmd, ...rest] = pos;

  if (o.version) return print(`${PRODUCT_NAME} ${ANIMA_VERSION}\n${ATTRIBUTION}`);
  if (o.help || !cmd) return print(HELP);

  switch (cmd) {
    case "new": {
      const file = rest[0] ?? fail("new: missing <file.anima>");
      if (existsSync(file)) fail(`${file} already exists`);
      writeDocument(file, createDocument({ name: file.replace(/^.*\//, "").replace(/\.anima$/, ""), width: num(o.width), height: num(o.height), background: o.background, fps: num(o.fps) }));
      return print({ created: file });
    }
    case "inspect": {
      const ed = createEditor(readDocument(rest[0] ?? fail("inspect: missing file")));
      return print(ed.execute("doc.inspect"));
    }
    case "run": {
      const [file, command, params] = rest;
      if (!file || !command) fail("run: usage raveanima run <file.anima> <command> [json-params]");
      const ed = createEditor(readDocument(file));
      const result = ed.execute(command, parseJson(params, "params"));
      const def = ed.command(command);
      if (def.mutates || command === "doc.new" || command === "doc.load") writeDocument(file, ed.doc);
      return print(result ?? { ok: true });
    }
    case "batch": {
      const [file, src] = rest;
      if (!file || !src) fail("batch: usage raveanima batch <file.anima> <steps.json | ->");
      const raw = src === "-" ? readFileSync(0, "utf8") : readFileSync(src, "utf8");
      const steps = z.array(z.object({ command: z.string(), params: z.unknown().optional() })).parse(parseJson(raw, "steps"));
      const ed = createEditor(readDocument(file));
      const results = ed.batch(steps);
      writeDocument(file, ed.doc);
      return print(results);
    }
    case "export": {
      const [file, out] = rest;
      if (!file || !out) fail("export: usage raveanima export <file.anima> <out>");
      return print(await exportTo(readDocument(file), out, { time: num(o.time), scale: num(o.scale), fps: num(o.fps), loops: num(o.loops) }));
    }
    case "sheet": {
      const [file, out] = rest;
      if (!file || !out) fail("sheet: usage raveanima sheet <file.anima> <out.png>");
      writeFileSync(out, await renderContactSheet(readDocument(file), { frames: num(o.frames), mode: o.keys ? "keys" : "even" }));
      return print({ path: out });
    }
    case "vectorize": {
      if (!o.ollama) fail("vectorize: --ollama <url> is required, the Unlimited-SVG runtime (e.g. http://127.0.0.1:11435). See docs/UNLIMITED_SVG.md");
      const client = new OllamaClient(o.ollama);
      const model = o.model ?? USVG_DEFAULT_MODEL;
      if (o.check) {
        const status = await checkVectorRuntime(client, model, { encodePng });
        if (status.status !== "ok") process.exitCode = 1;
        return print(status);
      }
      const [file, image] = rest;
      if (!file || !image === !o.node) fail("vectorize: usage raveanima vectorize <file.anima> (<image> | --node <id>) --ollama <url>");
      if (o.node && (o.width ?? o.x ?? o.y) !== undefined) fail("vectorize: --node places the result on the image node's box; drop --width, --x and --y");
      const backend = new LocalBackend(createEditor(readDocument(file)));
      const dump = o["dump-input"];
      const onInput = dump ? (png: Uint8Array) => writeFileSync(dump, png) : undefined;
      const result = o.node
        ? await vectorizeNode(backend, client, model, o.node, { name: o.name, onInput })
        : await vectorizeImage(backend, client, model, image!, { name: o.name, width: num(o.width), x: num(o.x), y: num(o.y), onInput });
      writeDocument(file, backend.editor.doc);
      return print(result);
    }
    case "commands": {
      const list = createEditor().commands(o.filter);
      if (o.json) return print(list.map((c) => ({ id: c.id, title: c.title, description: c.description, mutates: c.mutates, params: z.toJSONSchema(c.params, { io: "input", unrepresentable: "any" }) })));
      return print(list.map((c) => `${c.id.padEnd(18)} ${c.description}`).join("\n"));
    }
    case "guide":
      return print(GUIDE);
    case "mcp": {
      const backend = o.live ? new BridgeBackend(`http://127.0.0.1:${o.port ?? DEFAULT_BRIDGE_PORT}`, o["token-file"] ?? DEFAULT_TOKEN_FILE) : new LocalBackend();
      const url = o["vectorize-ollama"];
      if (o["vectorize-model"] && !url) fail("mcp: --vectorize-model needs --vectorize-ollama <url>");
      const vectorize = url ? { client: new OllamaClient(url), model: o["vectorize-model"] ?? USVG_DEFAULT_MODEL } : undefined;
      await runStdio({ backend, roots: o.root, vectorize });
      return;
    }
    default:
      fail(`unknown command "${cmd}". Run raveanima --help`);
  }
}
