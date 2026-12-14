import assert from "node:assert/strict";
import test from "node:test";
import { storage } from "../lib/indexedDBStore";
import { StorageManager } from "../lib/storage/StorageManager";
import { mockDesktopWindow } from "./desktopLifecycleTestUtils";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

test(
  "closing and installing own the exit from preflight through native handoff",
  { timeout: 10_000 },
  async (t) => {
    const broadcast = Object.getOwnPropertyDescriptor(
      globalThis,
      "BroadcastChannel",
    );
    Reflect.deleteProperty(globalThis, "BroadcastChannel");
    t.after(() => {
      if (broadcast)
        Object.defineProperty(globalThis, "BroadcastChannel", broadcast);
    });
    const { registerDesktopLifecycle } = await import("./desktopLifecycle");
    const { installDesktopUpdate } = await import("./installDesktopUpdate");
    const { isWorkspaceLocked } = await import("./workspaceEditLock");
    const { useTabStore } = await import("../store/useTabStore");
    const { useSettingsStore } = await import("../store/useSettingsStore");
    const { default: toast } = await import("../utils/toast");
    const originals = new Map(
      ["document", "HTMLElement"].map((name) => [
        name,
        Object.getOwnPropertyDescriptor(globalThis, name),
      ]),
    );
    Object.defineProperties(globalThis, {
      document: {
        configurable: true,
        value: { activeElement: null, body: { inert: false } },
      },
      HTMLElement: { configurable: true, value: class HTMLElement {} },
    });
    t.after(() => {
      for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    });
    t.mock.method(StorageManager.prototype, "get", async () => ({
      locale: "en",
      persistentDataEnabled: false,
    }));
    t.mock.method(StorageManager.prototype, "set", async () => {});
    t.mock.method(storage, "getItem", async () => null);
    let waitOnWrite: (() => Promise<void>) | undefined;
    t.mock.method(storage, "setItem", async (_key: string, value: unknown) => {
      await waitOnWrite?.();
      return value;
    });
    await useSettingsStore.getState().syncSettingsStore();
    useTabStore.setState({ hydrated: true });
    const errors: string[] = [];
    t.mock.method(toast, "error", (message: string) => {
      errors.push(message);
    });
    t.mock.method(console, "error", () => {});
    const destroyWhileLocked: boolean[] = [];
    let failDestroy = true;
    let nativeInstalls = 0;
    let answerDialog: (() => Promise<boolean>) | undefined;
    const close = mockDesktopWindow(t, async (command, options) => {
      switch (command) {
        case "plugin:window|destroy":
          destroyWhileLocked.push(isWorkspaceLocked());
          if (failDestroy) throw new Error("Fixture destroy failed");
          return;
        case "plugin:dialog|message": {
          const {
            OkCancelCustom: [accept, cancel],
          } = options.buttons as {
            OkCancelCustom: [string, string];
          };
          return (await (answerDialog?.() ?? true)) ? accept : cancel;
        }
        case "desktop_update_install":
          nativeInstalls++;
          throw "install";
        default:
          assert.fail(`Unexpected call ${command}`);
      }
    });
    await registerDesktopLifecycle();

    const writing = deferred<void>();
    const releaseWrite = deferred<void>();
    waitOnWrite = () => {
      writing.resolve();
      return releaseWrite.promise;
    };
    const closing = close();
    await Promise.race([
      writing.promise,
      closing.then(() =>
        assert.fail("The close handler did not reach AI storage"),
      ),
    ]);
    await close();
    const overlap = deferred<"saving">();
    const competing = installDesktopUpdate(() => overlap.resolve("saving"));
    const installing = await Promise.race([
      overlap.promise,
      competing.then(() => "blocked"),
    ]);
    releaseWrite.resolve();
    await Promise.allSettled([closing, competing]);
    assert.deepEqual(
      { installing, destroyWhileLocked, nativeInstalls },
      { installing: "blocked", destroyWhileLocked: [false], nativeInstalls: 0 },
    );

    waitOnWrite = undefined;
    const tabs = useTabStore.getState();
    const restoring = deferred<void>();
    const releaseRestore = deferred<void>();
    const delayedRestore = t.mock.method(tabs, "syncTabStore", () => {
      restoring.resolve();
      return releaseRestore.promise;
    });
    const dialog = deferred<void>();
    const answer = deferred<boolean>();
    answerDialog = () => {
      dialog.resolve();
      return answer.promise;
    };
    const cancelling = installDesktopUpdate(() =>
      assert.fail("Confirmation was cancelled"),
    );
    await restoring.promise;
    await close();
    assert.equal(
      await installDesktopUpdate(() => assert.fail("Duplicate install")),
      false,
    );
    assert.deepEqual(destroyWhileLocked, [false]);
    releaseRestore.resolve();
    await dialog.promise;
    await close();
    answer.resolve(false);
    assert.equal(await cancelling, false);
    delayedRestore.mock.restore();

    const stalled = deferred<void>();
    const releaseStall = deferred<void>();
    waitOnWrite = () => {
      stalled.resolve();
      return releaseStall.promise;
    };
    const timedClose = close();
    await stalled.promise;
    await timedClose;
    assert.equal(errors.length, 2);
    assert.deepEqual(destroyWhileLocked, [false]);
    assert.equal(
      await installDesktopUpdate(() =>
        assert.fail("Confirmation was cancelled"),
      ),
      false,
    );
    releaseStall.resolve();
    waitOnWrite = undefined;

    answerDialog = undefined;
    await assert.rejects(
      installDesktopUpdate(() => {}),
      (error) => error === "install",
    );
    assert.equal(nativeInstalls, 1);
    assert.equal(isWorkspaceLocked(), false);
    failDestroy = false;
    await close();
    await close();
    assert.equal(
      await installDesktopUpdate(() =>
        assert.fail("The window already closed"),
      ),
      false,
    );
    assert.deepEqual(destroyWhileLocked, [false, false]);
  },
);
