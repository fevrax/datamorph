import assert from "node:assert/strict";
import { test } from "node:test";

import OpenAI from "openai";

import {
  AIRequestSlot,
  createAIRequestId,
  collectOpenAIStream,
  collectResponsesStream,
  collectUtoolsStream,
  runAICompletion,
  type AICompletionCallbacks,
  type AIRequestOptions,
} from "./aiRequestLifecycle";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });

  return { promise, resolve, reject };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function runSDK(
  fetch: typeof globalThis.fetch,
  callbacks: AICompletionCallbacks,
  options: AIRequestOptions = {},
) {
  const client = new OpenAI({ apiKey: "mock-only", fetch, maxRetries: 0 });

  return runAICompletion(
    (request, guarded) =>
      collectOpenAIStream(request, guarded, () =>
        client.chat.completions.create(
          { model: "mock", messages: [], stream: true },
          { signal: request.signal },
        ),
      ),
    callbacks,
    options,
  );
}

test("SDK: cancel before headers settles immediately and aborts fetch", async () => {
  const controller = new AbortController();
  const started = deferred<AbortSignal>();
  const response = deferred<Response>();
  let complete = 0;
  let errors = 0;
  const result = runSDK(
    async (_url, init) => {
      started.resolve(init!.signal!);

      return response.promise;
    },
    {
      onComplete: () => complete++,
      onError: () => errors++,
    },
    { signal: controller.signal },
  );
  const transportSignal = await started.promise;

  controller.abort();
  assert.equal(await result, false);
  assert.equal(transportSignal.aborted, true);
  response.reject(new Error("late rejection"));
  await tick();
  assert.equal(complete, 0);
  assert.equal(errors, 0);
});

test("pre-aborted requests never start", async () => {
  const controller = new AbortController();

  controller.abort();
  assert.equal(
    await runAICompletion(
      async () => {
        throw new Error("must not start");
      },
      {
        onStart: () => assert.fail("must not start"),
        onError: () => assert.fail("cancel is silent"),
      },
      { signal: controller.signal },
    ),
    false,
  );
});

test("SDK: stream abort is not mistaken for successful completion", async () => {
  const controller = new AbortController();
  const chunks: string[] = [];
  let transportSignal: AbortSignal | undefined;
  let complete = 0;
  const result = await runSDK(
    async (_url, init) => {
      transportSignal = init!.signal!;

      return new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(
              new TextEncoder().encode(
                'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',
              ),
            );
            transportSignal!.addEventListener("abort", () =>
              stream.error(new DOMException("cancel", "AbortError")),
            );
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
    {
      onChunk: (chunk) => {
        chunks.push(chunk);
        controller.abort();
      },
      onComplete: () => complete++,
      onError: () => assert.fail("cancel is silent"),
    },
    { signal: controller.signal },
  );

  assert.equal(result, false);
  assert.deepEqual(chunks, ["partial"]);
  assert.equal(complete, 0);
  assert.equal(transportSignal?.aborted, true);
});

test("SDK connection failures and SDK timeout errors use onError once", async () => {
  for (const error of [
    new Error("offline"),
    new DOMException("deadline", "AbortError"),
  ]) {
    const errors: Error[] = [];

    assert.equal(
      await runSDK(
        async () => {
          throw error;
        },
        { onError: (e) => errors.push(e) },
      ),
      false,
    );
    assert.equal(errors.length, 1);
    if (error.name === "AbortError") {
      assert.equal(errors[0].name, "TimeoutError");
      assert.match(errors[0].message, /超时/);
    }
  }
});

test("deadline covers a stalled SDK stream after headers", async () => {
  let signal: AbortSignal | undefined;
  const errors: Error[] = [];

  assert.equal(
    await runSDK(
      async (_url, init) => {
        signal = init!.signal!;

        return new Response(
          new ReadableStream({
            start(stream) {
              signal!.addEventListener("abort", () =>
                stream.error(new DOMException("timeout", "AbortError")),
              );
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      },
      {
        onError: (e) => errors.push(e),
        onComplete: () => assert.fail("timed out"),
      },
      { timeoutMs: 20 },
    ),
    false,
  );
  assert.equal(signal?.aborted, true);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].name, "TimeoutError");
});

test("uTools cancellation works with optional, missing, or throwing abort; late chunks are ignored", async () => {
  for (const mode of ["supported", "missing", "throwing"]) {
    const controller = new AbortController();
    const pending = deferred<unknown>();
    let emit!: (chunk: { content?: string }) => void;
    let aborted = 0;
    const promise = Object.assign(
      pending.promise,
      mode === "missing"
        ? {}
        : {
            abort() {
              aborted++;
              if (mode === "throwing") throw new Error("provider abort failed");
            },
          },
    );
    const chunks: string[] = [];
    const result = runAICompletion(
      (request, callbacks) =>
        collectUtoolsStream(request, callbacks, (callback) => {
          emit = callback;

          return promise;
        }),
      {
        onChunk: (chunk) => chunks.push(chunk),
        onComplete: () => assert.fail("cancelled"),
        onError: () => assert.fail("cancelled"),
      },
      { signal: controller.signal },
    );

    emit({ content: "partial" });
    controller.abort();
    assert.equal(await result, false);
    emit({ content: "stale" });
    pending.reject(new Error("late"));
    await tick();
    assert.deepEqual(chunks, ["partial"]);
    assert.equal(aborted, mode === "missing" ? 0 : 1);
  }
});

test("uTools deadline reports same timeout and aborts provider", async () => {
  let aborted = 0;
  const errors: Error[] = [];

  assert.equal(
    await runAICompletion(
      (request, callbacks) =>
        collectUtoolsStream(request, callbacks, () =>
          Object.assign(new Promise(() => {}), {
            abort() {
              aborted++;
            },
          }),
        ),
      { onError: (e) => errors.push(e) },
      { timeoutMs: 5 },
    ),
    false,
  );
  assert.equal(aborted, 1);
  assert.equal(errors[0].name, "TimeoutError");
});

test("successful legacy two-argument callbacks complete once and release deadline", async () => {
  let aborted = 0;
  const output: string[] = [];

  assert.equal(
    await runAICompletion(
      (request, callbacks) =>
        collectUtoolsStream(request, callbacks, (emit) => {
          emit({ content: "ok" });

          return Object.assign(Promise.resolve(), {
            abort() {
              aborted++;
            },
          });
        }),
      { onComplete: (value) => output.push(value) },
    ),
    true,
  );
  assert.deepEqual(output, ["ok"]);
  assert.equal(aborted, 0);
});

function runResponsesSDK(
  fetch: typeof globalThis.fetch,
  callbacks: AICompletionCallbacks,
  options: AIRequestOptions = {},
) {
  const client = new OpenAI({ apiKey: "mock-only", fetch, maxRetries: 0 });

  return runAICompletion(
    (request, guarded) =>
      collectResponsesStream(request, guarded, () =>
        client.responses.create(
          { model: "mock", input: [], stream: true },
          { signal: request.signal },
        ),
      ),
    callbacks,
    options,
  );
}

test("Responses SDK: accumulates output_text deltas, ignores non-text events, and uses completed output_text", async () => {
  const chunks: Array<[string, string]> = [];
  const completed: string[] = [];
  const sse = [
    'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1"}}\n\n',
    'event: response.reasoning_summary_text.delta\ndata: {"type":"response.reasoning_summary_text.delta","delta":"thinking..."}\n\n',
    'event: response.function_call_arguments.delta\ndata: {"type":"response.function_call_arguments.delta","delta":"{\\"arg\\":1}"}\n\n',
    'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"{\\"ok\\": "}\n\n',
    'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"true}"}\n\n',
    'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","object":"response","output_text":"{\\"ok\\": true, \\"final\\": true}"}}\n\n',
  ].join("");

  const result = await runResponsesSDK(
    async () =>
      new Response(sse, {
        headers: { "content-type": "text/event-stream" },
      }),
    {
      onChunk: (chunk, accumulated) => chunks.push([chunk, accumulated]),
      onComplete: (final) => completed.push(final),
      onError: (error) => assert.fail(`unexpected error: ${error.message}`),
    },
  );

  assert.equal(result, true);
  assert.deepEqual(chunks, [
    ['{"ok": ', '{"ok": '],
    ["true}", '{"ok": true}'],
  ]);
  assert.deepEqual(completed, ['{"ok": true, "final": true}']);
});

test("Responses SDK: extracts completed text from response.output when output_text is omitted", async () => {
  const completed: string[] = [];
  const sse = [
    'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"draft"}\n\n',
    'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_2","object":"response","output":[{"type":"reasoning","summary":[]},{"type":"message","role":"assistant","content":[{"type":"output_text","text":"{\\"fixed\\":true}"}]}]}}\n\n',
  ].join("");

  const result = await runResponsesSDK(
    async () =>
      new Response(sse, {
        headers: { "content-type": "text/event-stream" },
      }),
    {
      onComplete: (final) => completed.push(final),
      onError: (error) => assert.fail(`unexpected error: ${error.message}`),
    },
  );

  assert.equal(result, true);
  assert.deepEqual(completed, ['{"fixed":true}']);
});

test("Responses SDK: stream abort is not mistaken for successful completion", async () => {
  const controller = new AbortController();
  const chunks: string[] = [];
  let transportSignal: AbortSignal | undefined;
  let complete = 0;

  const result = await runResponsesSDK(
    async (_url, init) => {
      transportSignal = init!.signal!;

      return new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(
              new TextEncoder().encode(
                'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"partial"}\n\n',
              ),
            );
            transportSignal!.addEventListener("abort", () =>
              stream.error(new DOMException("cancel", "AbortError")),
            );
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
    {
      onChunk: (chunk) => {
        chunks.push(chunk);
        controller.abort();
      },
      onComplete: () => complete++,
      onError: () => assert.fail("cancel is silent"),
    },
    { signal: controller.signal },
  );

  assert.equal(result, false);
  assert.deepEqual(chunks, ["partial"]);
  assert.equal(complete, 0);
  assert.equal(transportSignal?.aborted, true);
});

test("Responses SDK: response.failed after partial text fails instead of completing", async () => {
  const chunks: string[] = [];
  const errors: Error[] = [];
  const sse = [
    'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"{\\"half\\": "}\n\n',
    'event: response.failed\ndata: {"type":"response.failed","response":{"id":"resp_fail","object":"response","status":"failed","error":{"code":"server_error","message":"upstream boom"}}}\n\n',
  ].join("");

  const result = await runResponsesSDK(
    async () =>
      new Response(sse, {
        headers: { "content-type": "text/event-stream" },
      }),
    {
      onChunk: (chunk) => chunks.push(chunk),
      onComplete: () => assert.fail("failed response must not complete"),
      onError: (error) => errors.push(error),
    },
  );

  assert.equal(result, false);
  assert.deepEqual(chunks, ['{"half": ']);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /upstream boom/);
});

test("Responses SDK: response.incomplete after partial text fails instead of completing", async () => {
  const chunks: string[] = [];
  const errors: Error[] = [];
  const sse = [
    'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"{\\"truncated\\":"}\n\n',
    'event: response.incomplete\ndata: {"type":"response.incomplete","response":{"id":"resp_inc","object":"response","status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}}\n\n',
  ].join("");

  const result = await runResponsesSDK(
    async () =>
      new Response(sse, {
        headers: { "content-type": "text/event-stream" },
      }),
    {
      onChunk: (chunk) => chunks.push(chunk),
      onComplete: () => assert.fail("incomplete response must not complete"),
      onError: (error) => errors.push(error),
    },
  );

  assert.equal(result, false);
  assert.deepEqual(chunks, ['{"truncated":']);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /max_output_tokens/);
});

test("Responses SDK: stream ending before response.completed fails instead of completing", async () => {
  for (const sse of [
    'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"partial"}\n\n',
    'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_empty","status":"in_progress"}}\n\n',
  ]) {
    const errors: Error[] = [];
    const result = await runResponsesSDK(
      async () =>
        new Response(sse, {
          headers: { "content-type": "text/event-stream" },
        }),
      {
        onComplete: () =>
          assert.fail("stream without response.completed must not complete"),
        onError: (error) => errors.push(error),
      },
    );

    assert.equal(result, false);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /完成事件/);
  }
});

test("request slot prevents old callbacks/finally from updating a new request and cancels on cleanup", () => {
  const slot = new AIRequestSlot();
  const first = slot.start();

  slot.cancel();
  const second = slot.start();

  assert.equal(first.signal.aborted, true);
  assert.equal(slot.owns(first), false);
  slot.finish(first);
  assert.equal(slot.busy, true);
  assert.equal(slot.owns(second), true);
  slot.cancel();
  assert.equal(second.signal.aborted, true);
  assert.equal(slot.owns(second), false);
  assert.equal(slot.busy, false);
});

test("request IDs are unique and message snapshots support structuredClone and JSON", () => {
  const first = createAIRequestId();
  const second = createAIRequestId();

  assert.equal(typeof first, "string");
  assert.notEqual(first, second);
  const messages = [
    { role: "assistant", content: "partial", requestId: first },
  ];

  assert.deepEqual(structuredClone(messages), messages);
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), messages);
});
