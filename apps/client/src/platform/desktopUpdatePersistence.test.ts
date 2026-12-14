import assert from "node:assert/strict";
import test from "node:test";
import localforage from "localforage";
import { StorageManager } from "../lib/storage/StorageManager";
import { storage } from "../lib/indexedDBStore";

test("desktop update reads existing data before saving and can retry failed writes", async (t) => {
  let failSettingsRead = true;
  let failAIRead = true;
  let failTabRead = true;
  let failTabWrite = false;
  let waitOnTabWrite: Promise<void> | undefined;
  let checkCount = 0;
  let installCount = 0;
  const settingsRecord = {
    locale: "en",
    fontSize: "large",
    autoCheckDesktopUpdates: true,
  };
  const aiRecord = {
    routeType: "custom",
    customRoute: {
      apiKey: "fixture-key",
      model: "fixture",
      proxyUrl: "https://example.invalid/v1",
      temperature: 0.5,
    },
    routeEnabled: { custom: true },
  };
  const settingsWrites: Array<{ fontSize: string }> = [];
  const aiWrites: Array<{
    customRoute?: typeof aiRecord.customRoute;
    routeEnabled?: typeof aiRecord.routeEnabled;
  }> = [];
  const records = new Map<string, unknown>([
    ["schema", 2],
    [
      "document:original",
      {
        key: "original",
        title: "Existing",
        content: "existing document",
        revision: 1,
      },
    ],
  ]);
  t.mock.method(StorageManager.prototype, "get", async () => {
    if (failSettingsRead) throw new Error("Settings read blocked");
    return settingsRecord;
  });
  t.mock.method(
    StorageManager.prototype,
    "set",
    async (_key: string, value: { fontSize: string }) => {
      settingsWrites.push(value);
    },
  );
  t.mock.method(storage, "getItem", async () => {
    if (failAIRead) throw new Error("AI settings read blocked");
    return aiRecord;
  });
  t.mock.method(
    storage,
    "setItem",
    async (_key: string, value: (typeof aiWrites)[number]) => {
      aiWrites.push(value);
      return value;
    },
  );
  const createInstance = localforage.createInstance.bind(localforage);
  t.mock.method(
    localforage,
    "createInstance",
    (options: LocalForageOptions) => {
      const db = createInstance(options);
      if (options.storeName === "workspace_v2") {
        db.keys = async () => {
          if (failTabRead) throw new Error("Workspace read blocked");
          return [...records.keys()];
        };
        db.getItem = async <T>(key: string) =>
          (records.get(key) ?? null) as T | null;
        db.removeItem = async (key: string) => {
          records.delete(key);
        };
        db.setItem = async <T>(key: string, value: T) => {
          if (key.startsWith("document:")) {
            if (failTabWrite) throw new Error("Workspace write blocked");
            await waitOnTabWrite;
          }
          records.set(key, value);
          return value;
        };
      }
      return db;
    },
  );
  const globals = new Map(
    ["BroadcastChannel", "navigator", "window", "document", "HTMLElement"].map(
      (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)],
    ),
  );
  t.after(() => {
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  Reflect.deleteProperty(globalThis, "BroadcastChannel");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { onLine: true, language: "en" },
  });
  const { desktopUpdater } = await import("./desktopUpdater");
  const { installDesktopUpdate } = await import("./installDesktopUpdate");
  const { isWorkspaceLocked, setWorkspaceLocked } = await import(
    "./workspaceEditLock"
  );
  const { checkDesktopUpdate } = await import("../store/useUpdateStore");
  const { useOpenAIConfigStore } = await import(
    "../store/useOpenAIConfigStore"
  );
  const { useSettingsStore, flushSettingsStore } = await import(
    "../store/useSettingsStore"
  );
  const { useTabStore, flushTabStore } = await import("../store/useTabStore");
  t.after(() => setWorkspaceLocked(false));
  const window = new EventTarget();
  const body = { inert: false };
  Object.defineProperties(globalThis, {
    window: { configurable: true, value: window },
    document: { configurable: true, value: { activeElement: null, body } },
    HTMLElement: { configurable: true, value: class HTMLElement {} },
  });
  t.mock.method(desktopUpdater, "environment", async () => ({
    version: "1.0.0",
    os: "macos",
    arch: "aarch64",
    mode: "native",
  }));
  t.mock.method(desktopUpdater, "check", async () => {
    checkCount++;
    return { status: "current", version: "1.0.0" };
  });
  t.mock.method(desktopUpdater, "install", async () => {
    installCount++;
    assert.ok(isWorkspaceLocked());
    const tabs = useTabStore.getState();
    tabs.updateTabContent("original", "late formatter result");
    assert.equal(tabs.addTab("late import", "content"), "");
    assert.equal(tabs.getTabByKey("original")?.content, "latest edit");
  });

  const defaults = useSettingsStore.getState();
  await assert.rejects(defaults.syncSettingsStore());
  await checkDesktopUpdate(false);
  assert.equal(checkCount, 0);
  useSettingsStore.setState({ desktopUpdateCheckedAt: 5 });
  await assert.rejects(flushSettingsStore({ throwOnError: true }));
  assert.equal(settingsWrites.length, 0);
  const ai = useOpenAIConfigStore.getState();
  await ai.syncConfig();
  ai.updateRouteEnabled("custom", false);
  ai.updateCustomRouteConfig({ model: "unsafe defaults" });
  await assert.rejects(ai.flushConfig());
  assert.equal(aiWrites.length, 0);

  let confirmCount = 0;
  const confirm = async () => {
    confirmCount++;
    return true;
  };
  await assert.rejects(
    installDesktopUpdate(() => {}, confirm),
    (error) => error === "save",
  );
  assert.equal(confirmCount, 0);
  failSettingsRead = false;
  failAIRead = false;
  await defaults.syncSettingsStore();
  await ai.syncConfig({ throwOnError: true });
  assert.equal(useSettingsStore.getState().fontSize, "large");
  assert.equal(
    useOpenAIConfigStore.getState().customRoute.apiKey,
    "fixture-key",
  );

  await useTabStore.getState().syncTabStore();
  assert.equal(useTabStore.getState().restoreFailed, true);
  const draft = useTabStore
    .getState()
    .addTab("Temporary draft", "fallback workspace edit");
  await assert.rejects(
    installDesktopUpdate(() => {}, confirm),
    (error) => error === "save",
  );
  assert.equal(
    (records.get("document:original") as { content: string }).content,
    "existing document",
  );
  failTabRead = false;
  await useTabStore.getState().syncTabStore();
  assert.equal(
    useTabStore.getState().getTabByKey(draft)?.content,
    "fallback workspace edit",
  );
  assert.equal(useTabStore.getState().restoreFailed, false);

  ai.updateRouteEnabled("custom", false);
  ai.updateRouteEnabled("custom", true);
  await ai.flushConfig();
  assert.equal(aiWrites.at(-1)?.routeEnabled?.custom, true);
  assert.equal(aiWrites.at(-1)?.customRoute?.apiKey, "fixture-key");

  const blank = useTabStore.getState().addTab("Named blank tab", "");
  useSettingsStore.setState({ persistentDataEnabled: false });
  assert.equal(
    await installDesktopUpdate(
      () => {},
      async (message) => {
        assert.match(message, /export/);
        return false;
      },
    ),
    false,
  );
  assert.equal(
    useTabStore.getState().getTabByKey(blank)?.title,
    "Named blank tab",
  );
  useSettingsStore.setState({ persistentDataEnabled: true });

  let resume!: () => void;
  waitOnTabWrite = new Promise<void>((resolve) => {
    resume = resolve;
  });
  useTabStore.getState().updateTabContent("original", "edit before timeout");
  await assert.rejects(
    installDesktopUpdate(() => {}, confirm, 20),
    (error) => error === "save-timeout",
  );
  assert.ok(!isWorkspaceLocked());
  assert.equal(installCount, 0);
  resume();
  await flushTabStore({ throwOnError: true });

  useTabStore.getState().updateTabContent("original", "latest edit");
  failTabWrite = true;
  await assert.rejects(
    installDesktopUpdate(() => {}, confirm),
    (error) => error === "save",
  );
  assert.equal(useTabStore.getState().restoreFailed, false);
  assert.equal(useTabStore.getState().saveStatus, "error");
  assert.ok(!body.inert);
  assert.equal(installCount, 0);

  // No further edit is required to persist the failed snapshot on retry.
  failTabWrite = false;
  assert.ok(await installDesktopUpdate(() => {}, confirm));
  assert.equal(installCount, 1);
  assert.equal(useTabStore.getState().storageError, null);
  assert.equal(
    (records.get("document:original") as { content: string }).content,
    "latest edit",
  );
  assert.equal(settingsWrites.at(-1)?.fontSize, "large");
});
