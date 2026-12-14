import assert from "node:assert/strict";
import test from "node:test";
import localforage from "localforage";
import { StorageManager } from "../lib/storage/StorageManager";
import { storage } from "../lib/indexedDBStore";

test("closing after cancelling an update saves AI edits and keeps a private draft in memory", async (t) => {
  let readable = false;
  let aiWriteFails = false;
  let workspaceReads = 0;
  const workspaceWrites: string[] = [];
  const savedSettings = {
    persistentDataEnabled: true,
    fontSize: "large",
    locale: "en",
    autoDownloadDesktopUpdates: true,
  };
  const savedAI = {
    routeType: "custom",
    customRoute: {
      apiKey: "old-fixture",
      proxyUrl: "https://example.invalid/custom",
      model: "",
      temperature: 0.5,
    },
    ssooaiRoute: {
      apiKey: "clear-this-fixture",
      proxyUrl: "https://example.invalid/ssooai",
      model: "",
      temperature: 0.8,
    },
    defaultRoute: { model: "unrelated-model", temperature: 0.9 },
    routeEnabled: { custom: true, ssooai: true },
  };
  let settingsWritten: unknown;
  let aiWritten: unknown;
  t.mock.method(StorageManager.prototype, "get", async () => {
    if (!readable) throw new Error("Settings read unavailable");
    return savedSettings;
  });
  t.mock.method(
    StorageManager.prototype,
    "set",
    async (_key: string, value: unknown) => {
      settingsWritten = value;
    },
  );
  t.mock.method(storage, "getItem", async () => {
    if (!readable) throw new Error("AI settings read unavailable");
    return aiWritten ?? savedAI;
  });
  t.mock.method(storage, "setItem", async (_key: string, value: unknown) => {
    if (aiWriteFails) throw new Error("AI settings write unavailable");
    aiWritten = value;
    return value;
  });
  const createInstance = localforage.createInstance.bind(localforage);
  t.mock.method(
    localforage,
    "createInstance",
    (options: LocalForageOptions) => {
      const db = createInstance(options);
      if (options.storeName === "workspace_v2") {
        db.keys = async () => {
          workspaceReads++;
          return ["schema"];
        };
        db.getItem = async <T>() => null as T | null;
        db.removeItem = async (key: string) => {
          workspaceWrites.push(`removed ${key}`);
        };
        db.setItem = async <T>(key: string, value: T) => {
          workspaceWrites.push(key);
          return value;
        };
      }
      return db;
    },
  );
  const broadcast = Object.getOwnPropertyDescriptor(
    globalThis,
    "BroadcastChannel",
  );
  Reflect.deleteProperty(globalThis, "BroadcastChannel");
  t.after(() => {
    if (broadcast)
      Object.defineProperty(globalThis, "BroadcastChannel", broadcast);
  });
  const { installDesktopUpdate } = await import("./installDesktopUpdate");
  const { registerDesktopLifecycle } = await import("./desktopLifecycle");
  const { default: toast } = await import("../utils/toast");
  const { useOpenAIConfigStore } = await import(
    "../store/useOpenAIConfigStore"
  );
  const { useSettingsStore } = await import("../store/useSettingsStore");
  const { useTabStore } = await import("../store/useTabStore");
  const settings = useSettingsStore.getState();
  const ai = useOpenAIConfigStore.getState();
  await assert.rejects(settings.syncSettingsStore());
  await assert.rejects(ai.syncConfig({ throwOnError: true }));
  await useTabStore.getState().syncTabStore();
  settings.setPersistentDataEnabled(false);
  const draft = useTabStore
    .getState()
    .addTab("Only during this session", "private fixture draft");
  ai.updateCustomRouteConfig({ apiKey: "new-fixture" });
  ai.updateSsooaiRouteConfig({ apiKey: "" });
  ai.updateRouteEnabled("custom", false);
  assert.equal(Boolean(aiWritten), false);
  assert.equal(workspaceWrites.length, 0);

  readable = true;
  let confirmation = "";
  const accepts = await installDesktopUpdate(
    () => assert.fail("Cancelled before saving"),
    async (text) => {
      confirmation = text;
      return false;
    },
  );
  let destroys = 0;
  let errors = 0;
  const callbacks: Array<
    (event: { event: string; id: number }) => Promise<void>
  > = [];
  let closeListener: number | undefined;
  t.mock.method(toast, "error", () => {
    errors++;
  });
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: "main" } },
        transformCallback: (callback: (typeof callbacks)[number]) =>
          callbacks.push(callback) - 1,
        invoke: async (
          command: string,
          options: { event?: string; handler?: number; label?: string },
        ) => {
          if (command === "plugin:event|listen") {
            assert.equal(options.event, "tauri://close-requested");
            closeListener = options.handler;
            return 1;
          }
          assert.equal(command, "plugin:window|destroy");
          assert.equal(options.label, "main");
          destroys++;
        },
      },
    },
  });
  t.after(() => {
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });
  await registerDesktopLifecycle();
  assert.notEqual(closeListener, undefined);
  const close = () =>
    callbacks[closeListener!]({ event: "tauri://close-requested", id: 1 });

  readable = false;
  await close();
  assert.equal(
    destroys,
    0,
    "An unread configuration with edits must keep the window open",
  );
  assert.equal(Boolean(aiWritten), false);
  readable = true;
  aiWriteFails = true;
  await close();
  assert.equal(destroys, 0, "An AI write failure must keep the window open");
  assert.equal(errors, 2);
  aiWriteFails = false;
  await close();
  assert.equal(destroys, 1);
  const next = aiWritten as typeof savedAI;
  assert.deepEqual(
    {
      accepts,
      warning: /Local persistence is off.*export/.test(confirmation),
      workspaceReads,
      workspaceWrites,
      draft: useTabStore.getState().getTabByKey(draft)?.content,
      persistence: useSettingsStore.getState().persistentDataEnabled,
      fontSize: (settingsWritten as typeof savedSettings).fontSize,
      autoDownload: (settingsWritten as typeof savedSettings)
        .autoDownloadDesktopUpdates,
      customRoute: next.customRoute,
      ssooaiRoute: next.ssooaiRoute,
      enabled: next.routeEnabled,
      unrelatedModel: next.defaultRoute.model,
    },
    {
      accepts: false,
      warning: true,
      workspaceReads: 0,
      workspaceWrites: [],
      draft: "private fixture draft",
      persistence: false,
      fontSize: "large",
      autoDownload: true,
      customRoute: { ...savedAI.customRoute, apiKey: "new-fixture" },
      ssooaiRoute: { ...savedAI.ssooaiRoute, apiKey: "" },
      enabled: { default: true, utools: true, custom: false, ssooai: true },
      unrelatedModel: "unrelated-model",
    },
  );

  const reopenedPath = "../store/useOpenAIConfigStore.ts?reopened";
  const { useOpenAIConfigStore: reopened } = await import(reopenedPath);
  await reopened.getState().syncConfig({ throwOnError: true });
  assert.equal(reopened.getState().customRoute.apiKey, "new-fixture");
  assert.equal(reopened.getState().ssooaiRoute.apiKey, "");
});
