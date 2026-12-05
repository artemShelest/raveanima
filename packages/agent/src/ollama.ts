import { z } from "zod";

const REQUEST_TIMEOUT_MS = 15 * 60_000;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export interface ModelOptions {
  temperature: number;
  seed: number;
  num_ctx: number;
  num_predict: number;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
  images?: string[];
}

export interface ChatRequest {
  model: string;
  messages: readonly ChatMessage[];
  format: object;
  think: boolean;
  options: ModelOptions;
}

export interface ChatResult {
  content: string;
  thinking?: string;
  latencyMs: number;
  loadMs?: number;
  promptEvalMs?: number;
  evalMs?: number;
  promptTokens?: number;
  evalTokens?: number;
  doneReason?: string;
}

const ChatResponse = z.object({
  message: z.object({ content: z.string(), thinking: z.string().optional() }),
  done_reason: z.string().optional(),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
  load_duration: z.number().optional(),
  prompt_eval_duration: z.number().optional(),
  eval_duration: z.number().optional(),
});

const nsToMs = (ns: number | undefined) => (ns === undefined ? undefined : Math.round(ns / 1e6));

const ShowResponse = z.object({ capabilities: z.array(z.string()).default([]) });
const VersionResponse = z.object({ version: z.string() });
const TagsResponse = z.object({ models: z.array(z.object({ name: z.string() })) });

export class OllamaClient {
  readonly base: string;

  constructor(base: string) {
    const url = new URL(base);
    if (!LOOPBACK_HOSTS.has(url.hostname)) throw new Error(`Ollama must be at a loopback URL (127.0.0.1, localhost or [::1]); got ${base}. Inference stays local.`);
    this.base = url.origin;
  }

  async version(): Promise<string> {
    return VersionResponse.parse(await this.request("/api/version")).version;
  }

  async models(): Promise<string[]> {
    return TagsResponse.parse(await this.request("/api/tags")).models.map((m) => m.name);
  }

  async capabilities(model: string): Promise<string[]> {
    return ShowResponse.parse(await this.request("/api/show", { model })).capabilities;
  }

  async chat(req: ChatRequest, signal?: AbortSignal): Promise<ChatResult> {
    const started = performance.now();
    const res = ChatResponse.parse(await this.request("/api/chat", { ...req, stream: false }, signal));
    return {
      content: res.message.content,
      thinking: res.message.thinking || undefined,
      latencyMs: Math.round(performance.now() - started),
      loadMs: nsToMs(res.load_duration),
      promptEvalMs: nsToMs(res.prompt_eval_duration),
      evalMs: nsToMs(res.eval_duration),
      promptTokens: res.prompt_eval_count,
      evalTokens: res.eval_count,
      doneReason: res.done_reason,
    };
  }

  private async request(path: string, body?: object, signal?: AbortSignal): Promise<unknown> {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const { signal: combined, dispose } = eitherSignal(timeout, signal);
    let res: Response;
    let text: string;
    try {
      res = await fetch(this.base + path, {
        method: body ? "POST" : "GET",
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body && JSON.stringify(body),
        signal: combined,
        redirect: "error",
      });
      text = await res.text();
    } catch (err) {
      if (signal?.aborted) throw signal.reason;
      if (timeout.aborted) throw new Error(`Ollama ${path} did not answer within ${REQUEST_TIMEOUT_MS / 60_000} min.`);
      throw new Error(`Ollama is not reachable at ${this.base} (${causeOf(err)}). Start it with "ollama serve".`);
    } finally {
      dispose();
    }
    if (res.status === 404 && path === "/api/show") {
      const model = (body as { model: string }).model;
      throw new Error(`Model "${model}" is not installed in Ollama at ${this.base}. Run "ollama list" to see installed models or "ollama pull ${model}".`);
    }
    if (!res.ok) throw new Error(`Ollama ${path} failed with HTTP ${res.status}: ${text.slice(0, 500)}`);
    return JSON.parse(text);
  }
}

// AbortSignal.any is missing from WebKitGTK before 2.44, which older distros ship for the desktop webview.
function eitherSignal(a: AbortSignal, b?: AbortSignal): { signal: AbortSignal; dispose: () => void } {
  if (!b) return { signal: a, dispose: () => {} };
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  for (const s of [a, b]) {
    if (s.aborted) ctrl.abort();
    else s.addEventListener("abort", abort, { once: true });
  }
  return { signal: ctrl.signal, dispose: () => [a, b].forEach((s) => s.removeEventListener("abort", abort)) };
}

function causeOf(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause instanceof Error ? `: ${err.cause.message}` : "";
  return err.message + cause;
}
