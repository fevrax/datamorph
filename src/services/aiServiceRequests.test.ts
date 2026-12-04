import assert from "node:assert/strict";
import test from "node:test";

test("service uses responses API, preserves model/temperature/instructions/input, maps site 503, and falls back on 404/405", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  const warnings: string[] = [];
  let unavailable = false;
  let responsesUnsupportedStatus: 404 | 405 | null = null;
  let nonStreamTerminalResponse: Record<string, unknown> | null = null;
  let hangUntilAbort = false;
  let fetchAborted = false;

  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "));
  };

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { protocol: "https:", origin: "https://mock.example" } },
  });
  globalThis.fetch = async (input, init) => {
    if (hangUntilAbort) {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          fetchAborted = true;
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        });
      });
    }
    const url = String(input);
    const body = JSON.parse(String(init?.body));

    requests.push({ url, body });
    if (unavailable)
      return new Response(
        JSON.stringify({ error: { message: "unavailable" } }),
        { status: 503 },
      );

    if (url.endsWith("/responses")) {
      if (responsesUnsupportedStatus !== null) {
        return new Response(
          JSON.stringify({
            error: { message: "responses endpoint not supported" },
          }),
          { status: responsesUnsupportedStatus },
        );
      }

      if (!body.stream && nonStreamTerminalResponse) {
        return new Response(JSON.stringify(nonStreamTerminalResponse), {
          headers: { "content-type": "application/json" },
        });
      }

      return body.stream
        ? new Response(
            [
              'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"o"}\n\n',
              'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"k"}\n\n',
              'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","object":"response","status":"completed","output_text":"ok"}}\n\n',
            ].join(""),
            { headers: { "content-type": "text/event-stream" } },
          )
        : new Response(
            JSON.stringify({
              id: "resp_1",
              object: "response",
              status: "completed",
              output: [
                {
                  type: "message",
                  role: "assistant",
                  content: [{ type: "output_text", text: "ok" }],
                },
              ],
            }),
            { headers: { "content-type": "application/json" } },
          );
    }

    return body.stream
      ? new Response(
          'data: {"choices":[{"delta":{"content":"fallback-ok"}}]}\n\ndata: [DONE]\n\n',
          { headers: { "content-type": "text/event-stream" } },
        )
      : new Response(
          JSON.stringify({
            choices: [{ message: { content: "fallback-ok" } }],
          }),
          { headers: { "content-type": "application/json" } },
        );
  };
  await import("openai/shims/web");
  const { OpenAIService } = await import("./openAIService");
  const { useOpenAIConfigStore } = await import(
    "../store/useOpenAIConfigStore"
  );
  const originalState = useOpenAIConfigStore.getState();

  try {
    useOpenAIConfigStore.setState({
      routeType: "default",
      customRoute: {
        ...originalState.customRoute,
        apiKey: "mock-only",
        proxyUrl: "https://private.example/v1",
      },
    });
    const service = OpenAIService.createInstance();

    service.updateConfig({
      routeType: "custom",
      model: "instance-model",
      temperature: 0.2,
    });
    const chatRes = await service.chat({
      messages: [
        { role: "system", content: "sys" },
        { role: "user", content: "hello" },
      ],
      temperature: 0,
      max_tokens: 64,
    });
    assert.equal(chatRes.choices[0].message.content, "ok");
    assert.equal(requests[0].url, "https://private.example/v1/responses");
    assert.equal(requests[0].body.model, "instance-model");
    assert.equal(requests[0].body.temperature, 0);
    assert.equal(requests[0].body.store, false);
    assert.equal(requests[0].body.instructions, "sys");
    assert.deepEqual(requests[0].body.input, [
      { role: "user", content: "hello" },
    ]);
    assert.equal(requests[0].body.max_output_tokens, 64);

    await service.chat({ messages: [] });
    assert.equal(requests[1].body.temperature, 0.2);
    assert.equal(requests[1].body.store, false);

    // Non-streaming failed or incomplete responses must reject instead of returning choices.
    nonStreamTerminalResponse = {
      id: "resp_failed",
      object: "response",
      status: "failed",
      error: { code: "model_error", message: "non-stream failed" },
      output: [],
    };
    await assert.rejects(
      service.chat({
        messages: [{ role: "user", content: "x" }],
        silent: true,
      }),
      /non-stream failed/,
    );
    nonStreamTerminalResponse = {
      id: "resp_incomplete",
      object: "response",
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      output: [
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "partial" }],
        },
      ],
    };
    await assert.rejects(
      service.chat({
        messages: [{ role: "user", content: "x" }],
        silent: true,
      }),
      /max_output_tokens/,
    );
    nonStreamTerminalResponse = null;

    const chunks: Array<[string, string]> = [];
    const completed: string[] = [];
    const userPrompt =
      '修复 JSON\n\n以下是用户的JSON数据:\n```json\n{"a":1,}\n```';

    const streamRequestIndex = requests.length;

    assert.equal(
      await service.createChatCompletion(
        [
          { role: "system", content: "JSON 助手" },
          { role: "user", content: userPrompt },
        ],
        {
          onChunk: (chunk, accumulated) => chunks.push([chunk, accumulated]),
          onComplete: (value) => completed.push(value),
        },
      ),
      true,
    );
    assert.equal(
      requests[streamRequestIndex].url,
      "https://private.example/v1/responses",
    );
    assert.equal(requests[streamRequestIndex].body.model, "instance-model");
    assert.equal(requests[streamRequestIndex].body.temperature, 0.2);
    assert.equal(requests[streamRequestIndex].body.store, false);
    assert.equal(requests[streamRequestIndex].body.stream, true);
    assert.equal(requests[streamRequestIndex].body.instructions, "JSON 助手");
    assert.deepEqual(requests[streamRequestIndex].body.input, [
      { role: "user", content: userPrompt },
    ]);
    assert.deepEqual(chunks, [
      ["o", "o"],
      ["k", "ok"],
    ]);
    assert.deepEqual(completed, ["ok"]);

    // 404 and 405 on /v1/responses should automatically fall back to /v1/chat/completions.
    for (const status of [404, 405] as const) {
      responsesUnsupportedStatus = status;
      const beforeReqCount = requests.length;
      const beforeWarnCount = warnings.length;
      const fallbackCompleted: string[] = [];

      assert.equal(
        await service.createChatCompletion(
          [
            { role: "system", content: "sys" },
            { role: "user", content: "fallback test" },
          ],
          {
            onComplete: (value) => fallbackCompleted.push(value),
            onError: (error) =>
              assert.fail(`unexpected error on ${status}: ${error.message}`),
          },
        ),
        true,
      );
      assert.deepEqual(fallbackCompleted, ["fallback-ok"]);
      assert.equal(
        requests[beforeReqCount].url,
        "https://private.example/v1/responses",
      );
      assert.equal(
        requests[beforeReqCount + 1].url,
        "https://private.example/v1/chat/completions",
      );
      assert.deepEqual(requests[beforeReqCount + 1].body.messages, [
        { role: "system", content: "sys" },
        { role: "user", content: "fallback test" },
      ]);
      assert.equal(warnings.length, beforeWarnCount + 1);
      assert.match(warnings[beforeWarnCount], new RegExp(`HTTP ${status}`));

      const fallbackChat = await service.chat({
        messages: [{ role: "user", content: "non-stream fallback" }],
      });
      assert.equal(fallbackChat.choices[0].message.content, "fallback-ok");
    }
    responsesUnsupportedStatus = null;

    unavailable = true;
    const errors: Error[] = [];

    assert.equal(
      await service.createChatCompletion([], {
        onError: (error) => errors.push(error),
      }),
      false,
    );
    assert.match(errors[0].message, /unavailable/);
    service.updateConfig({ routeType: "default", model: "site-model" });
    assert.equal(
      await service.createChatCompletion([], {
        onError: (error) => errors.push(error),
      }),
      false,
    );
    assert.match(errors[1].message, /站点.*未配置.*私有API/);
    assert.equal(errors.length, 2);

    // Silent chat supports AbortSignal cancellation and forwards the abort to fetch.
    unavailable = false;
    hangUntilAbort = true;
    service.updateConfig({
      routeType: "custom",
      model: "instance-model",
      temperature: 0.2,
    });
    const abortController = new AbortController();
    const pendingChat = service.chat({
      messages: [{ role: "user", content: "name this tab" }],
      signal: abortController.signal,
      silent: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    abortController.abort();
    await assert.rejects(pendingChat, { name: "AbortError" });
    assert.equal(fetchAborted, true);
  } finally {
    console.warn = originalWarn;
    globalThis.fetch = originalFetch;
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    useOpenAIConfigStore.setState(originalState, true);
  }
});
