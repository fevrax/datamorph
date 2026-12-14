import assert from "node:assert/strict";

type CloseEvent = { event: string; id: number };

export function mockDesktopWindow(
  t: { after: (cleanup: () => void) => void },
  invoke: (
    command: string,
    options: Record<string, unknown>,
  ) => Promise<unknown>,
) {
  const callbacks: Array<(event: CloseEvent) => Promise<void>> = [];
  let closeListener: number | undefined;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: "main" } },
        transformCallback: (callback: (typeof callbacks)[number]) =>
          callbacks.push(callback) - 1,
        invoke: async (command: string, options: Record<string, unknown>) => {
          if (command === "plugin:event|listen") {
            assert.equal(options.event, "tauri://close-requested");
            assert.equal(typeof options.handler, "number");
            closeListener = options.handler as number;
            return 1;
          }
          return invoke(command, options);
        },
      },
    }),
  });
  t.after(() => {
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });
  return () => {
    assert.notEqual(closeListener, undefined);
    return callbacks[closeListener!]({
      event: "tauri://close-requested",
      id: 1,
    });
  };
}
