import assert from "node:assert/strict";
import test from "node:test";
import localforage from "localforage";
import { storage } from "../lib/indexedDBStore";
import { StorageManager } from "../lib/storage/StorageManager";

test("desktop close saves current settings and queued tab writes respect the persistence switch", async (t) => {
  const settingsWrites: unknown[] = [];
  t.mock.method(StorageManager.prototype, "get", async () => null);
  t.mock.method(storage, "getItem", async () => null);
  t.mock.method(
    storage,
    "setItem",
    async (_key: string, value: unknown) => value,
  );
  t.mock.method(
    StorageManager.prototype,
    "set",
    async (_key: string, value: unknown) => {
      settingsWrites.push(value);
    },
  );
  let pauseWorkspace: (() => Promise<void>) | undefined;
  const tabWrites: string[] = [];
  const createInstance = localforage.createInstance.bind(localforage);
  t.mock.method(
    localforage,
    "createInstance",
    (options: LocalForageOptions) => {
      const storage = createInstance(options);
      if (options.storeName === "workspace_v2") {
        storage.setItem = async <T>(key: string, value: T) => {
          tabWrites.push(key);
          if (key === "workspace") await pauseWorkspace?.();
          return value;
        };
      }
      return storage;
    },
  );

  const broadcastChannel = globalThis.BroadcastChannel;
  Reflect.deleteProperty(globalThis, "BroadcastChannel");
  const { flushAllStores } = await import("../store/flushAllStores").finally(
    () => {
      globalThis.BroadcastChannel = broadcastChannel;
    },
  );
  const { flushTabStore, useTabStore } = await import("../store/useTabStore");
  const { flushSettingsStore, useSettingsStore } = await import(
    "../store/useSettingsStore"
  );
  useTabStore.getState().initTab();
  useTabStore.setState({ hydrated: true });

  async function pauseWrite() {
    let started!: () => void;
    let resume!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const waiting = new Promise<void>((resolve) => {
      resume = resolve;
    });
    pauseWorkspace = () => {
      started();
      return waiting;
    };
    return { ready, resume };
  }

  const first = await pauseWrite();
  const closing = flushAllStores({ throwOnError: true });
  await first.ready;
  useSettingsStore.setState({ fontSize: "large" });
  first.resume();
  await closing;
  assert.equal(
    (settingsWrites.at(-1) as { fontSize: string }).fontSize,
    "large",
  );

  const second = await pauseWrite();
  const ongoing = flushTabStore();
  await second.ready;
  const writes = tabWrites.length;
  const queued = flushTabStore();
  useSettingsStore.setState({ persistentDataEnabled: false });
  useTabStore.setState(({ tabs }) => ({
    tabs: tabs.map((tab) => ({ ...tab, content: "memory only" })),
  }));
  second.resume();
  await Promise.all([ongoing, queued]);
  assert.equal(tabWrites.length, writes);
  await flushSettingsStore();
});
