import type { StaticMessage } from "@/i18n";
import { messageError } from "@/i18n/diagnostics";
import { APIConnectionTimeoutError } from "openai/error";

export interface AIRequestOptions {
  signal?: AbortSignal;
  /** Total request deadline, including stream consumption. Defaults to SDK's 10 minutes. */
  timeoutMs?: number;
}

export interface AICompletionCallbacks {
  onStart?: () => void;
  onProcessing?: (step: StaticMessage) => void;
  onChunk?: (chunk: string, accumulated: string) => void;
  onComplete?: (final: string) => void;
  onError?: (error: Error) => void;
}

export function normalizeAIError(error: unknown): Error {
  const result = error instanceof Error ? error : new Error(String(error));

  if (
    result instanceof APIConnectionTimeoutError ||
    result.name === "APIConnectionTimeoutError" ||
    result.name === "TimeoutError"
  ) {
    return Object.assign(messageError("AI 请求超时，请稍后重试。"), {
      name: "TimeoutError",
    });
  }

  return result;
}

export async function runAICompletion(
  operation: (
    request: AIRequestLifecycle,
    callbacks: AICompletionCallbacks,
  ) => Promise<string>,
  callbacks: AICompletionCallbacks = {},
  options: AIRequestOptions = {},
): Promise<boolean> {
  const request = new AIRequestLifecycle(options);
  const guarded: AICompletionCallbacks = {
    onProcessing: (step) => {
      if (request.active) callbacks.onProcessing?.(step);
    },
    onChunk: (chunk, accumulated) => {
      if (request.active) callbacks.onChunk?.(chunk, accumulated);
    },
  };
  let completed = false;

  try {
    request.check();
    callbacks.onStart?.();
    request.check();
    const result = await request.wait(operation(request, guarded));

    // The SDK swallows AbortError during iteration; a resolved stream can still be cancelled.
    request.check();
    callbacks.onComplete?.(result);
    guarded.onProcessing?.("处理完成");
    completed = true;

    return true;
  } catch (error) {
    if (!request.cancelled)
      callbacks.onError?.(
        normalizeAIError(
          request.signal.aborted ? request.signal.reason : error,
        ),
      );

    return false;
  } finally {
    request.dispose(!completed);
  }
}

export class AIRequestLifecycle {
  private controller = new AbortController();
  private disposed = false;
  private timeout: ReturnType<typeof setTimeout> | undefined;
  private abortHandlers = new Set<() => void>();
  private external?: AbortSignal;
  private cancel = () =>
    this.controller.abort(
      Object.assign(messageError("已取消生成"), { name: "AbortError" }),
    );

  constructor(options: AIRequestOptions) {
    this.external = options.signal;
    this.signal.addEventListener("abort", this.abortTransport);
    this.external?.addEventListener("abort", this.cancel, { once: true });
    if (this.external?.aborted) this.cancel();
    if (!this.signal.aborted) {
      this.timeout = setTimeout(
        () =>
          this.controller.abort(
            Object.assign(messageError("AI 请求超时，请稍后重试。"), {
              name: "TimeoutError",
            }),
          ),
        options.timeoutMs ?? 600_000,
      );
    }
  }

  get signal() {
    return this.controller.signal;
  }
  get active() {
    return !this.disposed && !this.signal.aborted;
  }
  get cancelled() {
    return this.signal.aborted && this.signal.reason?.name === "AbortError";
  }
  check() {
    if (this.signal.aborted) throw this.signal.reason;
  }

  private abortTransport = () => {
    for (const abort of this.abortHandlers) {
      try {
        abort();
      } catch {
        /* A provider's abort failure must not block local cancellation. */
      }
    }
    this.abortHandlers.clear();
  };

  onAbort(abort: () => void) {
    if (!this.active) {
      try {
        abort();
      } catch {
        /* Late transports still get a best-effort abort. */
      }
    } else this.abortHandlers.add(abort);
  }

  async wait<T>(promise: PromiseLike<T>): Promise<T> {
    // Always observe the provider promise, including rejection after cancellation.
    const observed = Promise.resolve(promise);
    let abort: () => void = () => {};
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(this.signal.reason);
      this.signal.addEventListener("abort", abort, { once: true });
      if (this.signal.aborted) abort();
    });

    try {
      return await Promise.race([observed, cancelled]);
    } finally {
      this.signal.removeEventListener("abort", abort);
    }
  }

  dispose(abortTransport = true) {
    this.disposed = true;
    clearTimeout(this.timeout);
    this.external?.removeEventListener("abort", this.cancel);
    if (abortTransport) this.abortTransport();
    this.abortHandlers.clear();
    this.signal.removeEventListener("abort", this.abortTransport);
  }
}

/** A component-owned request slot. Clearing before abort prevents reentrant stale callbacks. */
export class AIRequestSlot {
  private current: AbortController | null = null;
  start() {
    this.cancel();
    const controller = new AbortController();

    this.current = controller;

    return controller;
  }
  get busy() {
    return this.current !== null;
  }
  owns(controller: AbortController) {
    return this.current === controller && !controller.signal.aborted;
  }
  finish(controller: AbortController) {
    if (this.current === controller) this.current = null;
  }
  cancel() {
    const previous = this.current;

    this.current = null;
    previous?.abort();
  }
}

interface AIStream
  extends AsyncIterable<{
    choices: { delta?: { content?: string | null } }[];
  }> {
  controller: AbortController;
}

export interface ResponsesOutputLike {
  status?: string | null;
  error?: { message?: string | null; code?: string | null } | null;
  incomplete_details?: { reason?: string | null } | null;
  output_text?: string | null;
  output?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      text?: string;
    }>;
  }>;
}

export function assertResponseCompleted(
  response?: ResponsesOutputLike | null,
): void {
  if (!response) return;

  const errorMessage =
    typeof response.error?.message === "string" && response.error.message.trim()
      ? response.error.message.trim()
      : null;

  if (response.status === "failed" || errorMessage) {
    const code =
      typeof response.error?.code === "string" && response.error.code.trim()
        ? response.error.code.trim()
        : null;

    throw new Error(
      errorMessage ?? (code ? `AI 响应失败 (${code})` : "AI 响应失败"),
    );
  }

  if (response.status === "incomplete") {
    const reason =
      typeof response.incomplete_details?.reason === "string" &&
      response.incomplete_details.reason.trim()
        ? response.incomplete_details.reason.trim()
        : null;

    throw new Error(reason ? `AI 响应不完整 (${reason})` : "AI 响应不完整");
  }

  if (response.status && response.status !== "completed") {
    throw new Error(`AI 响应未完成 (${response.status})`);
  }
}

export function extractResponseOutputText(
  response?: ResponsesOutputLike | null,
): string | undefined {
  if (!response) return undefined;
  if (
    typeof response.output_text === "string" &&
    response.output_text.length > 0
  ) {
    return response.output_text;
  }
  if (Array.isArray(response.output)) {
    const texts: string[] = [];
    let foundOutputText = false;

    for (const item of response.output) {
      if (item.type !== "message" || !Array.isArray(item.content)) continue;
      for (const content of item.content) {
        if (
          content.type === "output_text" &&
          typeof content.text === "string"
        ) {
          foundOutputText = true;
          texts.push(content.text);
        }
      }
    }
    if (foundOutputText) return texts.join("");
  }
  if (typeof response.output_text === "string") {
    return response.output_text;
  }

  return undefined;
}

interface ResponsesStreamEventLike {
  type?: string;
  delta?: unknown;
  response?: unknown;
  message?: unknown;
  code?: unknown;
}

interface ResponsesStream extends AsyncIterable<ResponsesStreamEventLike> {
  controller: AbortController;
}

export async function collectResponsesStream(
  request: AIRequestLifecycle,
  callbacks: AICompletionCallbacks,
  create: () => PromiseLike<ResponsesStream>,
): Promise<string> {
  request.check();
  const stream = await request.wait(
    Promise.resolve(create()).then((stream) => {
      request.onAbort(() => stream.controller.abort());

      return stream;
    }),
  );

  callbacks.onProcessing?.("AI 正在接收数据...");
  let accumulated = "";
  let completed = false;
  let completedText: string | undefined;

  for await (const event of stream) {
    request.check();
    if (event.type === "response.output_text.delta") {
      const delta = typeof event.delta === "string" ? event.delta : "";

      if (delta) {
        accumulated += delta;
        callbacks.onChunk?.(delta, accumulated);
      }
    } else if (event.type === "response.completed") {
      const response = event.response as ResponsesOutputLike | null | undefined;

      assertResponseCompleted(response);
      completed = true;
      const extracted = extractResponseOutputText(response);

      if (extracted !== undefined) {
        completedText = extracted;
      }
    } else if (event.type === "response.failed") {
      const response = event.response as ResponsesOutputLike | null | undefined;

      assertResponseCompleted({ ...response, status: "failed" });
    } else if (event.type === "response.incomplete") {
      const response = event.response as ResponsesOutputLike | null | undefined;

      assertResponseCompleted({ ...response, status: "incomplete" });
    } else if (event.type === "error") {
      const message =
        typeof event.message === "string" && event.message.trim()
          ? event.message.trim()
          : null;
      const code =
        typeof event.code === "string" && event.code.trim()
          ? event.code.trim()
          : null;

      throw new Error(
        message ?? (code ? `AI 响应失败 (${code})` : "AI 响应失败"),
      );
    }
  }
  request.check();

  if (!completed) {
    throw new Error("AI 响应流提前结束，未收到完成事件");
  }

  return completedText && completedText.length > 0
    ? completedText
    : accumulated || completedText || "";
}

export async function collectOpenAIStream(
  request: AIRequestLifecycle,
  callbacks: AICompletionCallbacks,
  create: () => PromiseLike<AIStream>,
): Promise<string> {
  request.check();
  const stream = await request.wait(
    Promise.resolve(create()).then((stream) => {
      request.onAbort(() => stream.controller.abort());

      return stream;
    }),
  );

  callbacks.onProcessing?.("AI 正在接收数据...");
  let accumulated = "";

  for await (const chunk of stream) {
    request.check();
    const content = chunk.choices[0]?.delta?.content || "";

    if (content) {
      accumulated += content;
      callbacks.onChunk?.(content, accumulated);
    }
  }
  request.check();

  return accumulated;
}

export async function collectUtoolsStream(
  request: AIRequestLifecycle,
  callbacks: AICompletionCallbacks,
  create: (
    onChunk: (chunk: { content?: string; reasoning_content?: string }) => void,
  ) => PromiseLike<unknown> & { abort?: () => void },
): Promise<string> {
  request.check();
  let accumulated = "";
  const promise = create((chunk) => {
    if (!request.active) return;
    if (chunk.content) {
      accumulated += chunk.content;
      callbacks.onChunk?.(chunk.content, accumulated);
    }
    if (chunk.reasoning_content) callbacks.onProcessing?.("AI 正在推理中...");
  });

  request.onAbort(() => promise.abort?.());
  await request.wait(promise);
  request.check();

  return accumulated;
}

let requestSequence = 0;

/** Serializable so conversation snapshots remain compatible with IndexedDB. */
export function createAIRequestId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ?? `ai-${Date.now()}-${++requestSequence}`
  );
}
